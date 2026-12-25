import { afterEach, describe, expect, it, vi } from "vitest";
import { isbnsInText } from "../../electron/services/isbn-finder";
import { isValidIsbn } from "../api/bookCatalogs";
import { candidateToEditableMetadata, searchBookMetadata, type BookMetadataCandidate } from "../api/bookMetadataSearch";
import { matchConfidence, proposeForBook, suggestFields, titleLikeness } from "../api/metadataSuggestions";

const candidate = (fields: Partial<BookMetadataCandidate>): BookMetadataCandidate => ({
  id: "x", source: "google", sourceLabel: "", title: "Dom Casmurro", authors: ["Machado de Assis"], categories: [], ...fields,
});
const answer = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body))));
afterEach(() => vi.unstubAllGlobals());

describe("catalogs", () => {
  it("reads a record of the French library", async () => {
    answer(`<r><srw:recordData><oai_dc:dc><dc:identifier>http://catalogue.bnf.fr/ark:/1</dc:identifier><dc:title>Dom Casmurro / Machado de Assis ; trad. A. Quint</dc:title><dc:creator>Assis, Machado de (1839-1908). Auteur du texte</dc:creator><dc:contributor>Quint, Anne-Marie. Traducteur</dc:contributor><dc:publisher>A.M. Métailié (Paris)</dc:publisher><dc:date>1983</dc:date><dc:identifier>ISBN 286424019X</dc:identifier><dc:format>335 p. : 22 cm</dc:format><dc:language>fre</dc:language></oai_dc:dc></srw:recordData></r>`);
    expect((await searchBookMetadata("bnf", "Dom Casmurro", "title"))[0]).toMatchObject({
      title: "Dom Casmurro", authors: ["Machado de Assis"], translator: "Anne-Marie Quint", publisher: "A.M. Métailié", isbn10: "286424019X", pageCount: 335, language: "fr",
    });
  });
  it("reads a record of the German library", async () => {
    answer(`<r><recordData><dc><dc:title>Faust : Ausgabe / Goethe</dc:title><dc:creator>Goethe, Johann Wolfgang von [Verfasser]</dc:creator><dc:publisher>Königswinter : Petersberg Verlag</dc:publisher><dc:language>ger</dc:language><dc:identifier xsi:type="tel:ISBN">978-3-7553-0027-4 : EUR 12.00</dc:identifier><dc:subject>830 Deutsche Literatur</dc:subject></dc></recordData></r>`);
    expect((await searchBookMetadata("dnb", "Faust", "title"))[0]).toMatchObject({
      title: "Faust", subtitle: "Ausgabe", authors: ["Johann Wolfgang von Goethe"], publisher: "Petersberg Verlag", isbn13: "9783755300274", categories: ["Deutsche Literatur"],
    });
  });
  it("leaves the place out of the publisher and the kind of object out of the tags", async () => {
    answer(`<r><recordData><dc><dc:title>Dracula</dc:title><dc:creator>Stoker, Bram</dc:creator><dc:publisher>New York, N.Y. : Scholastic Inc.</dc:publisher><dc:subject>text</dc:subject><dc:subject>Vampires.</dc:subject></dc></recordData></r>`);
    expect((await searchBookMetadata("dnb", "Dracula", "title"))[0]).toMatchObject({ publisher: "Scholastic Inc.", categories: ["Vampires"] });
  });
  it("asks Apple for the large cover", async () => {
    answer({ results: [{ kind: "ebook", trackId: 1, trackName: "Dom Casmurro", artistName: "Machado de Assis", genres: ["Livros", "Ficção"], description: "Um <b>clássico</b>.<br/>Sim.", artworkUrl100: "https://is1-ssl.mzstatic.com/a.jpg/100x100bb.jpg" }] });
    expect((await searchBookMetadata("apple", "Dom Casmurro", "title"))[0]).toMatchObject({
      categories: ["Ficção"], description: "Um clássico . Sim.".replace(" .", "."), thumbnailUrl: "https://is1-ssl.mzstatic.com/a.jpg/1400x1400bb.jpg",
    });
  });
});

describe("suggestions", () => {
  it("separates authors and sorts by surname", () => {
    expect(candidateToEditableMetadata(candidate({ title: "O Livro", language: "pt-BR", authors: ["Ana Lima", "Beto Reis"] }))).toMatchObject({
      author: "Ana Lima & Beto Reis", authorSort: "Lima, Ana & Reis, Beto", titleSort: "Livro, O",
    });
    expect(candidateToEditableMetadata(candidate({}))).not.toHaveProperty("identifier");
  });
  it("gathers the values with their catalogs, the agreed one first", () => {
    const fields = suggestFields([candidate({ publisher: "Garnier" }), candidate({ source: "loc", publisher: "Ática" }), candidate({ source: "bnf", publisher: "ática" })]);
    expect(fields.publisher).toEqual([{ value: "Ática", sources: ["loc", "bnf"] }, { value: "Garnier", sources: ["google"] }]);
  });
  it("knows another book from the same one", () => {
    const book = { title: "Dom Casmurro", authors: ["Assis, Machado de"] };
    expect(matchConfidence(book, candidate({}))).toBe(1);
    expect(matchConfidence(book, candidate({ authors: ["Outra Pessoa"] }))).toBeLessThan(0.85);
    expect(matchConfidence({ ...book, authors: [] }, candidate({}))).toBeLessThan(0.85);
    expect(titleLikeness("Sapiens", "Sapiens: uma breve história")).toBe(0.9);
  });
  it("proposes only what is missing, in the language of the book", () => {
    const proposal = proposeForBook({ title: "Dom Casmurro", authors: ["Machado de Assis"], language: "pt", publisher: "Ática" }, [
      candidate({ language: "fr", publishedDate: "1983", description: "Un roman" }),
      candidate({ language: "pt-BR", publisher: "Garnier", publishedDate: "1899" }),
    ]);
    expect(proposal.patch).toMatchObject({ publishDate: { value: "1899" } });
    expect(proposal.patch).not.toHaveProperty("publisher");
    expect(proposal.patch).not.toHaveProperty("description");
  });
});

describe("ISBN in the pages", () => {
  it("checks the last digit", () => {
    expect(isValidIsbn("978-85-359-1484-9")).toBe(true);
    expect(isValidIsbn("978-85-359-1484-8")).toBe(false);
  });
  it("prefers the electronic edition and ignores phones", () => {
    expect(isbnsInText("Tel. 11 3707-3500 ISBN 978-85-359-1484-9 (impresso)\nISBN 978-3-7553-0027-4 (e-book)")).toEqual(["9783755300274", "9788535914849"]);
    expect(isbnsInText("Tel. 2864240190 / 286424019X")).toEqual([]);
  });
});
