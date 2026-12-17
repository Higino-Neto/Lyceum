// @vitest-environment node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backupFolderSegments,
  clampAppProperty,
  driveQueryLiteral,
  guessBookFromFileName,
  GoogleDriveService,
  type GoogleDriveDependencies,
} from "./google-drive";

const secrets = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`enc:${value}`),
  decryptString: (value: Buffer) => value.toString().replace(/^enc:/, ""),
};

let tempDir: string;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-drive-"));
});

afterEach(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });
}

function makeService(fetchImpl: typeof fetch, overrides: Partial<GoogleDriveDependencies> = {}) {
  const configPath = path.join(tempDir, "google-drive.json");
  fs.writeFileSync(configPath, JSON.stringify({ email: "me@gmail.com", encryptedRefreshToken: Buffer.from("enc:refresh").toString("base64"), scopeVersion: 2 }));
  const libraryPath = path.join(tempDir, "library");
  fs.mkdirSync(libraryPath, { recursive: true });
  return new GoogleDriveService({
    googleClient: { clientId: "client" },
    secrets,
    configPath,
    thumbnailCacheDir: path.join(tempDir, "thumbs"),
    libraryPath: () => libraryPath,
    hasLocalHash: () => false,
    listLocalBooks: () => [],
    libraryRoots: () => [{ type: "library", label: "Biblioteca", path: libraryPath }],
    uniqueFilePath: (directory, fileName) => path.join(directory, fileName),
    fetch: fetchImpl,
    ...overrides,
  });
}

/** Routes Drive API calls; the OAuth token endpoint always answers with a fresh token. */
function router(routes: Array<[RegExp, (url: URL, init: RequestInit) => Response | Promise<Response>]>) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async () => json({ access_token: "access", expires_in: 3600 })));
  const impl = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const readable = decodeURIComponent(url.href.replace(/\+/g, " "));
    for (const [pattern, handler] of routes) if (pattern.test(readable)) return handler(url, init);
    throw new Error(`unexpected ${init.method || "GET"} ${url.href}`);
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("file name helpers", () => {
  it("reads 'Author - Title' and drops release tags", () => {
    expect(guessBookFromFileName("Machado de Assis - Dom Casmurro (z-lib.org).epub")).toEqual({ author: "Machado de Assis", title: "Dom Casmurro" });
    expect(guessBookFromFileName("Le_Petit_Prince [1943].pdf")).toEqual({ title: "Le Petit Prince" });
  });

  it("escapes query literals", () => {
    expect(driveQueryLiteral("O'Brien \\ x")).toBe("'O\\'Brien \\\\ x'");
  });

  it("keeps app properties within Drive's 124-byte limit", () => {
    const value = clampAppProperty("title", "ã".repeat(200));
    expect(Buffer.byteLength("title") + Buffer.byteLength(value)).toBeLessThanOrEqual(124);
  });

  it("mirrors library and source folders in the backup", () => {
    const roots = [
      { type: "library" as const, label: "Biblioteca", path: "/lib" },
      { type: "source" as const, label: "Livros", path: "/home/me/Livros" },
    ];
    expect(backupFolderSegments("/lib/Francês/Camus/a.epub", roots)).toEqual(["Francês", "Camus"]);
    expect(backupFolderSegments("/lib/a.epub", roots)).toEqual([]);
    expect(backupFolderSegments("/home/me/Livros/Sci/b.pdf", roots)).toEqual(["Livros", "Sci"]);
    expect(backupFolderSegments("/elsewhere/c.pdf", roots)).toEqual(["Outros"]);
  });
});

describe("GoogleDriveService", () => {
  it("lists the picked books and the backup folder at the top, marking books already in the library", async () => {
    const { impl, calls } = router([
      [/\/files\?/, () => json({ files: [
        { id: "f1", name: "Lyceum", mimeType: "application/vnd.google-apps.folder", appProperties: { lyceumBackupRoot: "1" } },
        { id: "f2", name: "Francês", mimeType: "application/vnd.google-apps.folder" },
        { id: "b1", name: "Camus - L'Étranger.epub", mimeType: "application/epub+zip", size: "1024", sha256Checksum: "AAA", hasThumbnail: true },
        { id: "b2", name: "notes.gdoc", mimeType: "application/vnd.google-apps.document" },
        { id: "b3", name: "backup.pdf", mimeType: "application/pdf", appProperties: { lyceumBackup: "1", title: "Real Title", author: "Real Author" } },
      ] })],
    ]);
    const service = makeService(impl, { hasLocalHash: (hash) => hash === "aaa" });
    const listing = await service.list();
    expect(calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer access" });
    expect(calls[0]!.url.searchParams.get("q")).toBe("trashed = false");
    expect(listing.folders).toEqual([{ id: "f1", name: "Lyceum", modifiedTime: undefined }]);
    expect(listing.books.map((book) => [book.id, book.title, book.author, book.inLibrary])).toEqual([
      ["b1", "L'Étranger", "Camus", true],
    ]);
  });

  it("downloads a folder into the library and skips bytes already there", async () => {
    const known = Buffer.from("already here");
    const knownHash = crypto.createHash("sha256").update(known).digest("hex");
    const { impl } = router([
      [/\/files\/folder1\?fields=id,name&/, () => json({ id: "folder1", name: "Romances" })],
      [/\/files\?.*folder1/, () => json({ files: [
        { id: "a", name: "A.epub", mimeType: "application/epub+zip" },
        { id: "k", name: "Known.pdf", mimeType: "application/pdf" },
        { id: "sub", name: "Sub", mimeType: "application/vnd.google-apps.folder" },
      ] })],
      [/\/files\?.*sub/, () => json({ files: [{ id: "c", name: "C.pdf", mimeType: "application/pdf" }] })],
      [/\/files\/a\?alt=media/, () => new Response("book A")],
      [/\/files\/k\?alt=media/, () => new Response(known)],
      [/\/files\/c\?alt=media/, () => new Response("book C")],
    ]);
    const service = makeService(impl, { hasLocalHash: (hash) => hash === knownHash });
    const result = await service.download({ folderId: "folder1" });
    const library = path.join(tempDir, "library");
    expect(result).toMatchObject({ downloaded: 2, skipped: 1, failed: 0, targetFolder: "Romances" });
    expect(fs.readFileSync(path.join(library, "Romances", "A.epub"), "utf8")).toBe("book A");
    expect(fs.readFileSync(path.join(library, "Romances", "Sub", "C.pdf"), "utf8")).toBe("book C");
    expect(fs.existsSync(path.join(library, "Romances", "Known.pdf"))).toBe(false);
    expect(fs.readdirSync(path.join(library, "Romances")).some((name) => name.endsWith(".lyceum-download"))).toBe(false);
  });

  it("backs up only new books with a resumable upload and Lyceum metadata", async () => {
    const library = path.join(tempDir, "library");
    fs.mkdirSync(path.join(library, "Francês"), { recursive: true });
    const newBook = path.join(library, "Francês", "new.epub");
    const oldBook = path.join(library, "old.pdf");
    fs.writeFileSync(newBook, "new bytes");
    fs.writeFileSync(oldBook, "old bytes");
    let uploadedMetadata: Record<string, unknown> | undefined;
    let uploadedBody = "";
    const { impl } = router([
      [/lyceumBackupRoot/, () => json({ files: [{ id: "root-folder" }] })],
      [/key='lyceumBackup' and value='1'/, () => json({ files: [{ id: "x", appProperties: { lyceumHash: "oldhash" } }] })],
      [/mimeType != /, () => json({ files: [] })],
      [/name = 'Franc/, () => json({ files: [] })],
      [/\/drive\/v3\/files\?fields=id&supportsAllDrives/, (_url, init) => {
        expect(JSON.parse(String(init.body))).toMatchObject({ name: "Francês", parents: ["root-folder"] });
        return json({ id: "fr-folder" });
      }],
      [/upload\/drive\/v3\/files\?uploadType=resumable/, (_url, init) => {
        uploadedMetadata = JSON.parse(String(init.body));
        return new Response(null, { status: 200, headers: { Location: "https://www.googleapis.com/upload/session/1" } });
      }],
      [/upload\/session\/1/, async (_url, init) => {
        uploadedBody = Buffer.from(init.body as Uint8Array).toString();
        return json({ id: "uploaded" });
      }],
    ]);
    const service = makeService(impl, {
      listLocalBooks: () => [
        { fileHash: "NEWHASH", filePath: newBook, title: "Novo", author: "Autora" },
        { fileHash: "OLDHASH", filePath: oldBook, title: "Velho" },
      ],
    });
    const progress = vi.fn();
    const result = await service.backup({}, progress);
    expect(result).toMatchObject({ uploaded: 1, skipped: 1, failed: 0, folderId: "root-folder" });
    expect(uploadedMetadata).toMatchObject({
      name: "new.epub",
      parents: ["fr-folder"],
      appProperties: { lyceumBackup: "1", lyceumHash: "newhash", title: "Novo", author: "Autora" },
    });
    expect(uploadedBody).toBe("new bytes");
    expect(progress).toHaveBeenLastCalledWith({ operation: "backup", done: 2, total: 2 });
  });

  it("backs up only the chosen books and lists candidates with their folder and Drive state", async () => {
    const library = path.join(tempDir, "library");
    fs.mkdirSync(path.join(library, "Francês"), { recursive: true });
    const chosen = path.join(library, "Francês", "chosen.epub");
    const other = path.join(library, "other.pdf");
    fs.writeFileSync(chosen, "chosen bytes");
    fs.writeFileSync(other, "other bytes");
    const uploads: string[] = [];
    const { impl } = router([
      [/lyceumBackupRoot/, () => json({ files: [{ id: "root-folder" }] })],
      [/key='lyceumBackup' and value='1'/, () => json({ files: [{ id: "x", appProperties: { lyceumHash: "otherhash" } }] })],
      [/mimeType != /, () => json({ files: [] })],
      [/name = 'Franc/, () => json({ files: [{ id: "fr-folder" }] })],
      [/upload\/drive\/v3\/files\?uploadType=resumable/, (_url, init) => {
        uploads.push(String(JSON.parse(String(init.body)).name));
        return new Response(null, { status: 200, headers: { Location: "https://www.googleapis.com/upload/session/2" } });
      }],
      [/upload\/session\/2/, () => json({ id: "uploaded" })],
    ]);
    const service = makeService(impl, {
      listLocalBooks: () => [
        { fileHash: "CHOSENHASH", filePath: chosen, title: "Escolhido" },
        { fileHash: "OTHERHASH", filePath: other },
      ],
    });
    const candidates = await service.backupCandidates();
    expect(candidates).toEqual([
      expect.objectContaining({ fileHash: "chosenhash", title: "Escolhido", folder: ["Biblioteca", "Francês"], root: "library", inDrive: false }),
      expect.objectContaining({ fileHash: "otherhash", title: "other", folder: ["Biblioteca"], inDrive: true }),
    ]);
    const result = await service.backup({ fileHashes: ["chosenhash"] });
    expect(result).toMatchObject({ uploaded: 1, skipped: 0, failed: 0 });
    expect(uploads).toEqual(["chosen.epub"]);
  });

  it("drops tokens granted for the old full-Drive scope", async () => {
    const service = makeService(router([]).impl);
    fs.writeFileSync(path.join(tempDir, "google-drive.json"), JSON.stringify({ email: "me@gmail.com", encryptedRefreshToken: Buffer.from("enc:refresh").toString("base64") }));
    expect(service.getStatus().connected).toBe(false);
  });

  it("reports not-connected without a stored token", async () => {
    const { impl } = router([]);
    const service = makeService(impl);
    await service.disconnect();
    expect(service.getStatus()).toMatchObject({ connected: false, available: true });
    await expect(service.list()).rejects.toMatchObject({ code: "not-connected" });
  });
});
