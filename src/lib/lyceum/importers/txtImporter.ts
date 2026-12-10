import fs from "node:fs";
import path from "node:path";
import { createManifest, mergeBookMetadata } from "../schema/manifest";
import type { ImportInput, ImportResult, LyceumImporter } from "../schema/types";
import { buildTextualContent } from "../textual";
import { analyzeText, readableSourceText, splitTextChapters } from "./txtChapters";
import { countWords } from "../epub/htmlSanitizer";
import { writeLyceumPackageAsync } from "../package/write";
import { decodeTextBytes } from "../epub/containerParser";

export class TxtImporter implements LyceumImporter {
  inputFormat = "txt" as const;

  async import(input: ImportInput): Promise<ImportResult> {
    const text = decodeTextBytes(Uint8Array.from(await fs.promises.readFile(input.sourcePath)));
    const fallbackTitle = path.basename(input.sourcePath, path.extname(input.sourcePath));
    const metadata = mergeBookMetadata(fallbackTitle, input.metadata, text);
    const analysis = analyzeText(text.replace(/\r\n?/g, "\n"));
    const formatting = input.conversionOptions?.txtFormatting && input.conversionOptions.txtFormatting !== "auto" ? input.conversionOptions.txtFormatting : analysis.formatting;
    const chapters = splitTextChapters(text, metadata.title, {
      paragraphType: input.conversionOptions?.txtParagraphs,
      formatting: input.conversionOptions?.txtFormatting,
    });
    const textual = buildTextualContent(chapters);
    textual.fulltext = text;
    const manifest = createManifest({
      sourcePath: input.sourcePath,
      sourceFormat: "txt",
      metadata,
      primaryContentKind: "textual",
      contentKinds: ["textual"],
    });
    const pkg = await writeLyceumPackageAsync({
      rootPath: input.packageRoot,
      manifest,
      metadata,
      textual,
      sourcePath: input.sourcePath,
    });

    return {
      package: pkg,
      report: {
        sourceFormat: "txt",
        contentKinds: ["textual"],
        warnings: [],
        stats: {
          chapterCount: chapters.length,
          wordCount: text.split(/\s+/).filter(Boolean).length,
          sourceWordCount: countWords(readableSourceText(text, formatting)),
          paragraphType: input.conversionOptions?.txtParagraphs && input.conversionOptions.txtParagraphs !== "auto" ? input.conversionOptions.txtParagraphs : analysis.paragraphType,
          formatting,
        },
      },
    };
  }
}
