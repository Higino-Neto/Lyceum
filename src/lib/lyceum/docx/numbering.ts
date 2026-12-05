import { attr, child, children, numAttr, val, walk } from "./xml";
import { parseParaProps, parseRunProps, type ParaProps, type RunProps, type StyleSheet } from "./styles";
import type { DocxTheme } from "./theme";
import { bulletGlyph } from "./symbols";

/**
 * List numbering (numbering.xml). Word keeps one set of counters per abstract
 * definition, so separate `w:num` instances that share an abstractNum continue
 * each other's numbering unless a `w:lvlOverride/w:startOverride` restarts it.
 * Markers are rendered as text exactly as Word builds them ("1.2.", "a)",
 * "Art. 3º"), which a plain <ol> cannot express.
 */

export interface NumberingLevel {
  ilvl: number;
  start: number;
  format: string;
  text: string;
  justification: string;
  suffix: "tab" | "space" | "nothing";
  restartAfter?: number;
  isLegal: boolean;
  pPr: ParaProps;
  rPr: RunProps;
  pictureBullet?: string;
  styleLink?: string;
}

interface AbstractNumbering {
  id: string;
  levels: Map<number, NumberingLevel>;
  numStyleLink?: string;
  styleLink?: string;
}

interface NumberingInstance {
  numId: string;
  abstractId: string;
  overrides: Map<number, { start?: number; level?: NumberingLevel }>;
}

export interface ListMarker {
  text: string;
  level: NumberingLevel;
  numId: string;
  ilvl: number;
}

export class Numbering {
  private readonly abstracts = new Map<string, AbstractNumbering>();
  private readonly instances = new Map<string, NumberingInstance>();
  private readonly counters = new Map<string, Array<number | undefined>>();
  private readonly startedOverrides = new Set<string>();
  /** Picture bullets: numPicBulletId → image relationship id. */
  readonly pictureBullets = new Map<string, string>();
  /** Document language, for cardinalText/ordinalText list numbers. */
  language?: string;

  static parse(document: Document | null, theme: DocxTheme): Numbering {
    const numbering = new Numbering();
    const root = document?.documentElement;
    if (!root) return numbering;
    for (const picture of children(root, "numPicBullet")) {
      const id = attr(picture, "numPicBulletId");
      walk(picture, (node) => {
        const relationshipId = node.localName === "imagedata" ? attr(node, "id") : node.localName === "blip" ? attr(node, "embed") : undefined;
        if (id && relationshipId) {
          numbering.pictureBullets.set(id, relationshipId);
          return true;
        }
        return false;
      });
    }
    for (const abstract of children(root, "abstractNum")) {
      const id = attr(abstract, "abstractNumId");
      if (!id) continue;
      const levels = new Map<number, NumberingLevel>();
      for (const level of children(abstract, "lvl")) {
        const parsed = parseLevel(level, theme);
        levels.set(parsed.ilvl, parsed);
      }
      numbering.abstracts.set(id, {
        id,
        levels,
        numStyleLink: val(abstract, "numStyleLink"),
        styleLink: val(abstract, "styleLink"),
      });
    }
    for (const num of children(root, "num")) {
      const numId = attr(num, "numId");
      const abstractId = val(num, "abstractNumId");
      if (!numId || !abstractId) continue;
      const overrides = new Map<number, { start?: number; level?: NumberingLevel }>();
      for (const override of children(num, "lvlOverride")) {
        const ilvl = numAttr(override, "ilvl") ?? 0;
        const start = numAttr(child(override, "startOverride"), "val");
        const levelNode = child(override, "lvl");
        overrides.set(ilvl, { start, level: levelNode ? parseLevel(levelNode, theme) : undefined });
      }
      numbering.instances.set(numId, { numId, abstractId, overrides });
    }
    return numbering;
  }

  /**
   * `numStyleLink` points at a numbering style whose w:numPr names the real
   * list; follow it so documents using list styles still get their levels.
   */
  private resolveAbstract(abstractId: string, sheet: StyleSheet): AbstractNumbering | undefined {
    let abstract = this.abstracts.get(abstractId);
    for (let depth = 0; abstract?.numStyleLink && depth < 4; depth += 1) {
      const style = sheet.styles.get(abstract.numStyleLink);
      const linkedNumId = style?.pPr.numId;
      const linked = linkedNumId ? this.instances.get(linkedNumId) : undefined;
      if (!linked || linked.abstractId === abstract.id) break;
      abstract = this.abstracts.get(linked.abstractId);
    }
    return abstract;
  }

  level(numId: string, ilvl: number, sheet: StyleSheet): NumberingLevel | undefined {
    const instance = this.instances.get(numId);
    if (!instance) return undefined;
    const override = instance.overrides.get(ilvl)?.level;
    if (override) return override;
    return this.resolveAbstract(instance.abstractId, sheet)?.levels.get(ilvl);
  }

  /** Advances the counters and returns the marker of one list paragraph. */
  next(numId: string, ilvl: number, sheet: StyleSheet): ListMarker | null {
    if (numId === "0") return null;
    const instance = this.instances.get(numId);
    if (!instance) return null;
    const abstract = this.resolveAbstract(instance.abstractId, sheet);
    if (!abstract) return null;
    const levelOf = (index: number) => instance.overrides.get(index)?.level ?? abstract.levels.get(index);
    const level = levelOf(ilvl);
    if (!level) return null;

    const key = abstract.id;
    let counters = this.counters.get(key);
    if (!counters) {
      counters = [];
      this.counters.set(key, counters);
    }
    // A w:num with startOverride restarts its levels the first time it is used.
    for (const [overrideLevel, override] of instance.overrides) {
      const overrideKey = `${numId}:${overrideLevel}`;
      if (override.start !== undefined && !this.startedOverrides.has(overrideKey)) {
        this.startedOverrides.add(overrideKey);
        counters[overrideLevel] = override.start - 1;
        for (let deeper = overrideLevel + 1; deeper < 9; deeper += 1) counters[deeper] = undefined;
      }
    }
    counters[ilvl] = (counters[ilvl] ?? level.start - 1) + 1;
    // Deeper levels restart after a higher level is used (lvlRestart refines it).
    for (let deeper = ilvl + 1; deeper < 9; deeper += 1) {
      const deeperLevel = levelOf(deeper);
      const restartAfter = deeperLevel?.restartAfter;
      if (restartAfter === 0) continue;
      if (restartAfter === undefined || ilvl < restartAfter) {
        counters[deeper] = undefined;
      }
    }

    const text = level.format === "bullet"
      ? bulletGlyph(level.text, level.rPr.fontAscii)
      : level.text.replace(/%(\d)/g, (_, digit: string) => {
        const index = Number(digit) - 1;
        const source = levelOf(index);
        const value = counters[index] ?? (source ? source.start : 1);
        // isLgl forces Arabic numerals for the inherited levels ("1.1" not "I.1").
        const format = level.isLegal && index < ilvl ? "decimal" : source?.format ?? "decimal";
        return formatNumber(value, format, this.language);
      });
    return { text, level, numId, ilvl };
  }
}

function parseLevel(level: Element, theme: DocxTheme): NumberingLevel {
  const suffix = val(level, "suff");
  const restart = numAttr(child(level, "lvlRestart"), "val");
  return {
    ilvl: numAttr(level, "ilvl") ?? 0,
    start: numAttr(child(level, "start"), "val") ?? 1,
    format: val(level, "numFmt") ?? "decimal",
    text: val(level, "lvlText") ?? "",
    justification: val(level, "lvlJc") ?? "left",
    suffix: suffix === "space" || suffix === "nothing" ? suffix : "tab",
    // lvlRestart is 1-based: "restart after level N"; 0 means never.
    restartAfter: restart === undefined ? undefined : restart === 0 ? 0 : restart - 1,
    isLegal: Boolean(child(level, "isLgl")) && attr(child(level, "isLgl"), "val") !== "0",
    pPr: parseParaProps(child(level, "pPr"), theme),
    rPr: parseRunProps(child(level, "rPr"), theme),
    pictureBullet: val(level, "lvlPicBulletId"),
    styleLink: val(level, "pStyle"),
  };
}

// ----- number formats -----------------------------------------------------------

function toRoman(value: number): string {
  if (value <= 0 || value >= 4000) return String(value);
  const table: Array<[number, string]> = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
    [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
  ];
  let result = "";
  let remaining = value;
  for (const [amount, symbol] of table) {
    while (remaining >= amount) {
      result += symbol;
      remaining -= amount;
    }
  }
  return result;
}

/** Word letters repeat instead of carrying: 26 → z, 27 → aa, 28 → bb. */
function toLetters(value: number, alphabet: string): string {
  if (value <= 0) return String(value);
  const letters = [...alphabet];
  const index = (value - 1) % letters.length;
  const repeat = Math.floor((value - 1) / letters.length) + 1;
  return letters[index]!.repeat(repeat);
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function englishCardinal(value: number): string {
  if (value < 20) return ONES[value] ?? String(value);
  if (value < 100) return `${TENS[Math.floor(value / 10)]}${value % 10 ? `-${ONES[value % 10]}` : ""}`;
  if (value < 1000) return `${ONES[Math.floor(value / 100)]} hundred${value % 100 ? ` ${englishCardinal(value % 100)}` : ""}`;
  return String(value);
}

function englishOrdinal(value: number): string {
  const irregular: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
  const words = englishCardinal(value);
  const match = /([a-z]+)$/.exec(words);
  if (!match) return words;
  const last = match[1]!;
  const ordinal = irregular[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return words.slice(0, -last.length) + ordinal;
}

const PT_ONES = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const PT_TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const PT_HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

function portugueseCardinal(value: number): string {
  if (value < 20) return PT_ONES[value]!;
  if (value < 100) return `${PT_TENS[Math.floor(value / 10)]}${value % 10 ? ` e ${PT_ONES[value % 10]}` : ""}`;
  if (value === 100) return "cem";
  if (value < 1000) return `${PT_HUNDREDS[Math.floor(value / 100)]}${value % 100 ? ` e ${portugueseCardinal(value % 100)}` : ""}`;
  return String(value);
}

const PT_ORD_ONES = ["", "primeiro", "segundo", "terceiro", "quarto", "quinto", "sexto", "sétimo", "oitavo", "nono"];
const PT_ORD_TENS = ["", "décimo", "vigésimo", "trigésimo", "quadragésimo", "quinquagésimo", "sexagésimo", "septuagésimo", "octogésimo", "nonagésimo"];
const PT_ORD_HUNDREDS = ["", "centésimo", "ducentésimo", "trecentésimo", "quadringentésimo", "quingentésimo", "sexcentésimo", "septingentésimo", "octingentésimo", "noningentésimo"];

function portugueseOrdinal(value: number): string {
  if (value <= 0 || value >= 1000) return `${value}º`;
  return [PT_ORD_HUNDREDS[Math.floor(value / 100)], PT_ORD_TENS[Math.floor((value % 100) / 10)], PT_ORD_ONES[value % 10]].filter(Boolean).join(" ");
}

const ES_ONES = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const ES_TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const ES_HUNDREDS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

function spanishCardinal(value: number): string {
  if (value < 30) return ES_ONES[value]!;
  if (value < 100) return `${ES_TENS[Math.floor(value / 10)]}${value % 10 ? ` y ${ES_ONES[value % 10]}` : ""}`;
  if (value === 100) return "cien";
  if (value < 1000) return `${ES_HUNDREDS[Math.floor(value / 100)]}${value % 100 ? ` ${spanishCardinal(value % 100)}` : ""}`;
  return String(value);
}

const ES_ORD = ["", "primero", "segundo", "tercero", "cuarto", "quinto", "sexto", "séptimo", "octavo", "noveno", "décimo"];

const FR_ONES = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const FR_TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

function frenchCardinal(value: number): string {
  if (value < 20) return FR_ONES[value]!;
  if (value < 100) {
    const tens = Math.floor(value / 10);
    const unit = value % 10;
    if (tens === 7 || tens === 9) return `${FR_TENS[tens]}${tens === 7 && unit === 1 ? "-et-" : "-"}${FR_ONES[10 + unit]}`;
    if (unit === 0) return tens === 8 ? "quatre-vingts" : FR_TENS[tens]!;
    return `${FR_TENS[tens]}${unit === 1 && tens !== 8 ? "-et-" : "-"}${FR_ONES[unit]}`;
  }
  if (value < 1000) {
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    const head = hundreds === 1 ? "cent" : `${FR_ONES[hundreds]} cent${rest ? "" : "s"}`;
    return rest ? `${head} ${frenchCardinal(rest)}` : head;
  }
  return String(value);
}

function frenchOrdinal(value: number): string {
  if (value === 1) return "premier";
  const cardinal = frenchCardinal(value);
  return cardinal.replace(/(cinq)$/, "cinqu").replace(/neuf$/, "neuv").replace(/e$/, "").replace(/s$/, "") + "ième";
}

const DE_ONES = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
const DE_TENS = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];

function germanCardinal(value: number): string {
  if (value < 20) return DE_ONES[value]!;
  if (value < 100) return `${value % 10 ? `${value % 10 === 1 ? "ein" : DE_ONES[value % 10]}und` : ""}${DE_TENS[Math.floor(value / 10)]}`;
  if (value < 1000) return `${Math.floor(value / 100) === 1 ? "ein" : DE_ONES[Math.floor(value / 100)]}hundert${value % 100 ? germanCardinal(value % 100) : ""}`;
  return String(value);
}

function germanOrdinal(value: number): string {
  const irregular: Record<number, string> = { 1: "erste", 3: "dritte", 7: "siebte", 8: "achte" };
  if (irregular[value]) return irregular[value]!;
  return `${germanCardinal(value)}${value < 20 ? "te" : "ste"}`;
}

function cardinalText(value: number, language?: string): string {
  const code = (language ?? "en").slice(0, 2).toLowerCase();
  if (code === "pt") return portugueseCardinal(value);
  if (code === "es") return spanishCardinal(value);
  if (code === "fr") return frenchCardinal(value);
  if (code === "de") return germanCardinal(value);
  return englishCardinal(value);
}

function ordinalText(value: number, language?: string): string {
  const code = (language ?? "en").slice(0, 2).toLowerCase();
  if (code === "pt") return portugueseOrdinal(value);
  if (code === "es") return ES_ORD[value] ?? `${value}.º`;
  if (code === "fr") return frenchOrdinal(value);
  if (code === "de") return germanOrdinal(value);
  return englishOrdinal(value);
}

function ordinalNumber(value: number, language?: string): string {
  const code = (language ?? "en").slice(0, 2).toLowerCase();
  if (code === "pt" || code === "es") return `${value}º`;
  if (code === "fr") return value === 1 ? "1er" : `${value}e`;
  if (code === "de") return `${value}.`;
  return ordinalSuffix(value);
}

function ordinalSuffix(value: number): string {
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
const CHINESE_DIGITS = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function chineseCounting(value: number): string {
  if (value < 10) return CHINESE_DIGITS[value]!;
  if (value < 20) return `十${value % 10 ? CHINESE_DIGITS[value % 10] : ""}`;
  if (value < 100) return `${CHINESE_DIGITS[Math.floor(value / 10)]}十${value % 10 ? CHINESE_DIGITS[value % 10] : ""}`;
  return String(value);
}

export function formatNumber(value: number, format: string, language?: string): string {
  switch (format) {
    case "decimal": return String(value);
    case "decimalZero": return value < 10 ? `0${value}` : String(value);
    case "upperRoman": return toRoman(value);
    case "lowerRoman": return toRoman(value).toLowerCase();
    case "upperLetter": return toLetters(value, "ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    case "lowerLetter": return toLetters(value, "abcdefghijklmnopqrstuvwxyz");
    case "ordinal": return ordinalNumber(value, language);
    case "cardinalText": return cardinalText(value, language).replace(/^./, (c) => c.toUpperCase());
    case "ordinalText": return ordinalText(value, language).replace(/^./, (c) => c.toUpperCase());
    case "decimalEnclosedCircle":
    case "decimalEnclosedCircleChinese": return [...CIRCLED][value - 1] ?? String(value);
    case "decimalEnclosedParen": return `(${value})`;
    case "decimalEnclosedFullstop": return `${value}.`;
    case "decimalFullWidth":
    case "decimalFullWidth2": return String(value).replace(/\d/g, (digit) => String.fromCharCode(0xff10 + Number(digit)));
    case "decimalHalfWidth": return String(value);
    case "russianLower": return toLetters(value, "абвгдежзиклмнопрстуфхцчшщэюя");
    case "russianUpper": return toLetters(value, "АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ");
    case "hebrew2": return toLetters(value, "אבגדהוזחטיכלמנסעפצקרשת");
    case "arabicAlpha": return toLetters(value, "أبتثجحخدذرزسشصضطظعغفقكلمنهوي");
    case "greekLower": return toLetters(value, "αβγδεζηθικλμνξοπρστυφχψω");
    case "greekUpper": return toLetters(value, "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ");
    case "chineseCounting":
    case "chineseCountingThousand":
    case "ideographTraditional":
    case "japaneseCounting":
    case "taiwaneseCounting": return chineseCounting(value);
    case "ideographDigital":
    case "chineseLegalSimplified": return String(value).split("").map((digit) => CHINESE_DIGITS[Number(digit)]).join("");
    case "aiueo": return toLetters(value, "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン");
    case "iroha": return toLetters(value, "イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス");
    case "none": return "";
    case "bullet": return "•";
    default: return String(value);
  }
}
