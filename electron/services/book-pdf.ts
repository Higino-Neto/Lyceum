import fs from "node:fs";
import path from "node:path";
import { isPathWithin } from "./file-service";
import type { BookPdfRequest } from "./save-copy-types";
import { say } from "../main-text";

/** The PDF a copy or a print starts from: pages Lyceum set, the edited one, or the book. */
export async function bookPdfSource(request: BookPdfRequest, original: string, pagesFolder: () => string, workspace: string): Promise<string> {
  let source = original;
  if (request.pagesFile) {
    source = path.resolve(request.pagesFile);
    if (!isPathWithin(pagesFolder(), source)) throw new Error(say("Unknown pages", "Páginas desconhecidas"));
  } else if (request.edited?.byteLength) {
    source = path.join(workspace, "edited.pdf");
    await fs.promises.writeFile(source, request.edited);
  }
  if (path.extname(source).toLowerCase() !== ".pdf") throw new Error(say("This book has no PDF pages", "Este livro não tem páginas em PDF"));
  return source;
}
