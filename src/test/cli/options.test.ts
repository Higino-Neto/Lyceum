// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resolveConversionOptions, renderOptionList } from "../../cli/commands/convert";
import { parseCommandArgs } from "../../cli/framework/parse";
import { CONVERSION_FLAGS, CONVERSION_FLAG_LIST, conversionOptionsFromFlags, flagApplies } from "../../cli/options/conversionOptions";
import { metadataFromFlags } from "../../cli/options/metadataOptions";
import { createProgram, GLOBAL_OPTIONS } from "../../cli/program";
import { DEFAULT_CONVERSION_OPTIONS } from "../../lib/lyceum/conversion/defaults";

const convert = createProgram("0").commands.find((command) => command.name === "convert")!;
const parse = (argv: string[]) => parseCommandArgs(convert, GLOBAL_OPTIONS, ["in.epub", "out.pdf", ...argv]).options;

describe("conversion option mapping", () => {
  it("has a flag for every engine option, with unique names", () => {
    for (const key of Object.keys(DEFAULT_CONVERSION_OPTIONS)) expect(CONVERSION_FLAGS).toHaveProperty(key);
    const names = convert.options.flatMap((option) => [option.name, ...(option.aliases ?? [])]);
    expect(new Set(names).size).toBe(names.length);
    const shorts = convert.options.map((option) => option.short).filter(Boolean);
    expect(new Set(shorts).size).toBe(shorts.length);
  });

  it("maps flags to engine options, including unit-bearing names and aliases", () => {
    const options = conversionOptionsFromFlags(parse([
      "--pdf-page-size", "A5", "--pdf-margin-top", "12.5", "--paper-size", "Letter", "--pdf-font-size", "11",
      "--no-generate-index", "--kindle-profile", "scribe", "--txt-line-ending", "lf", "--page-numbers", "off",
    ]));
    expect(options).toEqual({
      pdfPageSize: "Letter",
      pdfMarginTopMm: 12.5,
      pdfFontSizePt: 11,
      generateIndex: false,
      kindleProfile: "scribe",
      txtLineEnding: "lf",
      pageNumbers: "off",
    });
  });

  it("layers profile defaults, recipe and flags, and selects the custom image preset", () => {
    const fromDefaults = resolveConversionOptions(parse([]));
    expect(fromDefaults.options.pdfMarginTopMm).toBe(DEFAULT_CONVERSION_OPTIONS.pdfMarginTopMm);
    expect(fromDefaults.options.imageMaxWidth).toBeUndefined();
    const recipe = { lyceumRecipe: 1, options: { pdfFontSizePt: 18, pdfLineHeight: 1.8 } };
    const layered = resolveConversionOptions(parse(["--pdf-font-size", "9", "--image-max-width", "800"]), recipe);
    expect(layered.options).toMatchObject({ pdfFontSizePt: 9, pdfLineHeight: 1.8, imageMaxWidth: 800, imagePreset: "custom" });
    const preset = resolveConversionOptions(parse(["--image-preset", "kindle-scribe", "--image-quality", "60"]));
    expect(preset.options.imagePreset).toBe("kindle-scribe");
  });

  it("filters options by conversion direction", () => {
    const pdfOnly = CONVERSION_FLAGS.pdfPageSize;
    expect(flagApplies(pdfOnly, "epub", "pdf")).toBe(true);
    expect(flagApplies(pdfOnly, "epub", "azw3")).toBe(false);
    expect(flagApplies(CONVERSION_FLAGS.kindleProfile, "epub", "azw3")).toBe(true);
    expect(flagApplies(CONVERSION_FLAGS.kindleProfile, "epub", "pdf")).toBe(false);
    const list = renderOptionList("epub", "pdf");
    expect(list).toContain("pdf-include-toc");
    expect(list).not.toContain("--kindle-profile");
    expect(CONVERSION_FLAG_LIST.filter((entry) => entry.pending).map((entry) => entry.key)).toEqual(["txtChapterHeadings"]);
  });
});

describe("metadata flags", () => {
  it("normalises authors, tags, rating, series index and identifiers", () => {
    const meta = parseCommandArgs(createProgram("0").commands.find((command) => command.name === "meta")!, GLOBAL_OPTIONS, [
      "book.epub", "-a", "Ana; Bob & Carla", "--tags", "a; b ,c", "-r", "3.5", "-i", "2.50",
      "--identifier", "isbn:978-0-14-143976-1", "--identifier", "mobi-asin:B000X", "--identifier", "google:abc", "--publisher", "",
    ]).options;
    expect(metadataFromFlags(meta)).toEqual({
      author: "Ana & Bob & Carla",
      subject: "a, b, c",
      rating: 7,
      seriesIndex: "2.5",
      isbn: "9780141439761",
      asin: "B000X",
      schemeIdentifiers: { google: "abc" },
      publisher: "",
    });
  });

  it("rejects invalid ISBNs, dates and identifiers", () => {
    expect(() => metadataFromFlags({ isbn: "123" })).toThrow(/ISBN/);
    expect(() => metadataFromFlags({ pubdate: "yesterday-ish" })).toThrow(/pubdate/);
    expect(() => metadataFromFlags({ identifier: ["novalue"] })).toThrow(/TYPE:VALUE/);
  });
});
