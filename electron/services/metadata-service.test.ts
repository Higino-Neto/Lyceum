import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdmZip from "adm-zip";
import type { BookState } from "../infrastructure/sqlite-library-book-repository";
import { readBookMetadataFromFile } from "../../src/lib/lyceum/metadata/fileMetadata";
import { writeBookMetadataSafely } from "../../src/lib/lyceum/metadata/safeWrite";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import { changesFromFile, createMetadataService, DEFAULT_METADATA_SETTINGS, metadataForFile } from "./metadata-service";

const hashOf = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const OPF = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:1</dc:identifier><dc:title>Velho</dc:title><dc:publisher>Editora</dc:publisher><dc:language>pt</dc:language></metadata><manifest/><spine/></package>`;

describe("metadata service", () => {
  let folder: string;
  let documents: DocumentRecord[];
  let open: Set<string>;
  let settings = { ...DEFAULT_METADATA_SETTINGS };
  const replaced = vi.fn();
  const history = new Map<string, BookState>();

  const addBook = (name: string, extra: Partial<DocumentRecord> = {}) => {
    const filePath = path.join(folder, `${name}.epub`);
    const zip = new AdmZip();
    zip.addFile("META-INF/container.xml", Buffer.from(`<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>`));
    zip.addFile("book.opf", Buffer.from(OPF));
    zip.addFile("name.txt", Buffer.from(name));
    zip.writeZip(filePath);
    const document = { id: documents.length + 1, title: "Velho", filePath, fileType: "epub", fileHash: hashOf(filePath), publisher: "Editora", author: null, subject: null, ...extra } as DocumentRecord;
    documents.push(document);
    return document;
  };
  const service = () => createMetadataService({
    byHash: (hash) => documents.find((document) => document.fileHash === hash),
    byId: (id) => documents.find((document) => document.id === id),
    pending: () => documents.filter((document) => document.metadataPending),
    save: (changes) => {
      const before: BookState = { books: [], logs: [], files: documents.map((document) => ({ ...document })) };
      const changed = new Set<number>();
      for (const { fileHash, patch } of changes) {
        const file = documents.find((document) => document.fileHash === fileHash)!;
        for (const document of documents.filter((other) => other === file || (other.libraryBookId && other.libraryBookId === file.libraryBookId))) {
          Object.assign(document, patch);
          changed.add(document.id);
        }
      }
      return { before, changed: [...changed] };
    },
    restore: (before) => before.files.flatMap(({ fileHash: _, ...old }) => {
      const document = documents.find((entry) => entry.id === old.id)!;
      if (document.title === old.title && document.author === old.author && document.rating === old.rating) return [];
      Object.assign(document, old, { author: old.author ?? "" });
      return [document.id];
    }),
    setFileState: (id, state) => {
      const document = documents.find((entry) => entry.id === id)!;
      if (state.pending !== undefined) document.metadataPending = Number(state.pending);
      if (state.embedded) document.embeddedMetadata = JSON.stringify(state.embedded);
    },
    history: {
      add: (batch, before) => { history.set(batch, before); },
      take: (batch) => { const before = history.get(batch) ?? null; history.delete(batch); return before; },
    },
    writeFile: async (input) => {
      const { embedded, ...fileResult } = await writeBookMetadataSafely(input.filePath, input.fileType, input.metadata, input.backupPath);
      return { fileResult, embedded, ...(fileResult.success ? { fileHash: hashOf(input.filePath), fileSize: fs.statSync(input.filePath).size } : {}) };
    },
    updateIdentity: (from, to) => { documents.find((document) => document.fileHash === from)!.fileHash = to; },
    replaced,
    isOpen: (hash) => open.has(hash),
    settings: () => settings,
    backupFolder: path.join(folder, "backups"),
  });

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-metadata-"));
    documents = [];
    open = new Set();
    settings = { ...DEFAULT_METADATA_SETTINGS };
    replaced.mockClear();
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("saves and takes back the rating with the rest, in every format of the book", async () => {
    addBook("a", { libraryBookId: "b", rating: 0 });
    addBook("c", { libraryBookId: "b", rating: 0 });
    const metadata = service();
    const saved = await metadata.save([{ fileHash: documents[0]!.fileHash, patch: { rating: 8 } }]);
    expect(documents.map((document) => document.rating)).toEqual([8, 8]);
    expect((await readBookMetadataFromFile(documents[0]!.filePath, "epub")).rating).toBe(8);
    await metadata.undo(saved.batchId);
    expect(documents.map((document) => document.rating)).toEqual([0, 0]);
    expect((await readBookMetadataFromFile(documents[0]!.filePath, "epub")).rating).toBeUndefined();
  });

  it("writes the file, keeps a copy, and puts everything back on undo", async () => {
    const book = addBook("a");
    const first = book.fileHash;
    const metadata = service();
    const saved = await metadata.save([{ fileHash: first, patch: { title: "Novo", author: "Ana & Beto", publisher: "", mainSubject: "poetry", mainSubjectLabel: "Poesia", subject: "Clássicos" } }]);
    expect(saved.items).toMatchObject([{ from: first, outcome: "written", warnings: [] }]);
    const embedded = await readBookMetadataFromFile(book.filePath, "epub");
    expect(embedded).toMatchObject({ title: "Novo", author: "Ana & Beto", subject: "Poesia, Clássicos", identifier: "urn:uuid:1" });
    expect(embedded.publisher).toBeUndefined();
    expect(replaced).toHaveBeenCalledWith(first, book.fileHash, book.filePath);
    expect(fs.readdirSync(path.join(folder, "backups"))).toHaveLength(1);

    await metadata.undo(saved.batchId);
    expect(await readBookMetadataFromFile(book.filePath, "epub")).toMatchObject({ title: "Velho", publisher: "Editora" });
    expect((await readBookMetadataFromFile(book.filePath, "epub")).author).toBeUndefined();
  });

  it("waits for an open book to be closed", async () => {
    const book = addBook("a");
    open.add(book.fileHash);
    const metadata = service();
    expect((await metadata.save([{ fileHash: book.fileHash, patch: { title: "Novo" } }])).items[0]!.outcome).toBe("pending");
    expect(await metadata.flush()).toBe(0);
    expect((await readBookMetadataFromFile(book.filePath, "epub")).title).toBe("Velho");
    open.clear();
    expect(await metadata.flush()).toBe(1);
    expect((await readBookMetadataFromFile(book.filePath, "epub")).title).toBe("Novo");
  });

  it("writes the other files of the book too", async () => {
    const book = addBook("a", { libraryBookId: "x" });
    const other = addBook("b", { libraryBookId: "x" });
    await service().save([{ fileHash: book.fileHash, patch: { title: "Novo", author: "Ana" } }]);
    expect(await readBookMetadataFromFile(other.filePath, "epub")).toMatchObject({ title: "Novo", author: "Ana" });
  });

  it("leaves the file alone when asked to", async () => {
    const book = addBook("a");
    const before = hashOf(book.filePath);
    settings = { ...settings, writeToFile: false };
    expect((await service().save([{ fileHash: book.fileHash, patch: { title: "Novo" } }])).items[0]!.outcome).toBe("library");
    expect(hashOf(book.filePath)).toBe(before);
    expect(book.title).toBe("Novo");
  });

  it("never writes over an .opf of another program", async () => {
    const book = addBook("a");
    const own = addBook("b");
    fs.writeFileSync(path.join(folder, "a.opf"), "<package/>");
    settings = { ...settings, sidecar: true };
    await service().save([book, own].map(({ fileHash }) => ({ fileHash, patch: { author: "Ana" } })));
    expect(fs.readFileSync(path.join(folder, "a.opf"), "utf8")).toBe("<package/>");
    expect(fs.readFileSync(path.join(folder, "b.opf"), "utf8")).toContain("Ana");
  });

  it("brings only what another program changed in the file", () => {
    const document = { title: "Meu título", publisher: "Minha", mainSubjectLabel: "Poesia", subject: "a", embeddedMetadata: JSON.stringify({ title: "Velho", publisher: "Editora", subject: "Poesia, a" }) } as unknown as DocumentRecord;
    expect(changesFromFile(document, { title: "Velho", publisher: "Outra", subject: "Poesia, a, b" })).toEqual({ publisher: "Outra", subject: "a, b" });
    expect(changesFromFile({ ...document, embeddedMetadata: null }, { publisher: "Outra", author: "Ana" })).toEqual({ author: "Ana" });
  });

  it("sends the subtitle with the title", () => {
    expect(metadataForFile({ title: "Sapiens", subtitle: "Uma breve história", fileType: "epub" } as DocumentRecord).title).toBe("Sapiens: Uma breve história");
  });
});
