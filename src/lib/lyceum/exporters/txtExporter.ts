import fs from "node:fs";
import path from "node:path";
import type { ExportInput, ExportResult, LyceumExporter } from "../schema/types";
import { htmlToPlainText } from "../textual";
import { countWords } from "../epub/htmlSanitizer";

export class TxtExporter implements LyceumExporter {
  outputFormat = "txt" as const;

  canExport(pkg: ExportInput["package"]) {
    return pkg.textual
      ? { supported: true }
      : { supported: false, reason: "O pacote .lyceum nao possui conteudo textual." };
  }

  async export(input: ExportInput): Promise<ExportResult> {
    if (!input.package.textual) {
      throw new Error("O pacote .lyceum nao possui conteudo textual exportavel para TXT.");
    }

    await fs.promises.mkdir(path.dirname(input.outputPath), { recursive: true });
    // Block structure from the chapters (paragraph per line, blank line
    // between blocks; the package fulltext is collapsed for search). A TXT
    // source keeps its original text as the fulltext, so TXT -> TXT is exact.
    const headings = input.conversionOptions?.txtChapterHeadings !== false;
    const fromTxt = headings && input.package.manifest.sourceFormat === "txt" && input.package.textual.fulltext;
    const normalized = (fromTxt
      ? input.package.textual.fulltext
      : input.package.textual.chapters
        .map((chapter) => htmlToPlainText(chapter.xhtml, { headings }) || (headings ? chapter.title : "") || "")
        .filter(Boolean)
        .join("\n\n\n"))
      .replace(/\r\n?/g, "\n");
    const content = input.conversionOptions?.txtLineEnding === "lf"
      ? normalized
      : normalized.replace(/\n/g, "\r\n");
    await fs.promises.writeFile(input.outputPath, content, "utf8");

    return {
      outputPath: input.outputPath,
      outputFormat: "txt",
      report: {
        outputFormat: "txt",
        warnings: [],
        stats: {
          wordCount: normalized.split(/\s+/).filter(Boolean).length,
          textWords: countWords(normalized),
        },
      },
    };
  }
}
