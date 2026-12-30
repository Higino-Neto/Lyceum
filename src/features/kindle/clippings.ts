/**
 * The passages a Kindle keeps in "documents/My Clippings.txt". The device
 * writes one entry after another, in its own language:
 *
 *   Title (Author)
 *   - Your Highlight on page 12 | Location 123-125 | Added on Monday, 3 March 2025 21:04:11
 *
 *   The passage
 *   ==========
 */

export interface KindlePassage {
  title: string;
  author: string | null;
  text: string;
  /** What was written about the passage on the device. */
  note: string;
  page: number | null;
  /** Kindle locations, the same whatever the size of the letters. */
  start: number | null;
  end: number | null;
  addedAt: string | null;
}

interface Entry extends KindlePassage {
  isNote: boolean;
}

const NOTE = /\b(note|nota|notiz|notitie)\b/i;
const HIGHLIGHT = /highlight|destaque|subrayado|surlign|surbrill|markierung|evidenziaz|markering/i;
const PAGE = /(?:page|página|pagina|seite)\s+(\d+)/i;
const PLACE = /(?:location|loc\.|posição|posición|posizione|emplacement|position|locatie)\s*(\d+)(?:\s*[-–]\s*(\d+))?/i;

const MONTHS: readonly string[][] = [
  ["jan", "ene"], ["feb", "fev", "fév"], ["mar", "mär", "mrz"], ["apr", "abr", "avr"], ["may", "mai", "mag", "mei"], ["jun", "juin", "giu"],
  ["jul", "juil", "lug"], ["aug", "ago", "août"], ["sep", "set"], ["oct", "out", "okt", "ott"], ["nov"], ["dec", "dez", "dic", "déc"],
];

/** "segunda-feira, 3 de março de 2025 21:04:11", "Monday, March 3, 2025 9:04:11 PM"… */
export function parseClippingDate(text: string): string | null {
  const year = /\b(20\d\d)\b/.exec(text)?.[1];
  const words = text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  const month = words.map((word) => MONTHS.findIndex((names) => names.some((name) => word.startsWith(name))))
    // Weekdays come first and some look like months ("mardi", "sexta" does not): the last one is the month.
    .filter((index) => index >= 0).pop();
  const day = /(?:^|[^\d:])(\d{1,2})(?![\d:])/.exec(text)?.[1];
  if (!year || month === undefined || !day) return null;
  const time = /(\d{1,2}):(\d\d)(?::(\d\d))?\s*([ap]\.?m)?/i.exec(text);
  let hour = Number(time?.[1] ?? 0);
  if (/^p/i.test(time?.[4] ?? "") && hour < 12) hour += 12;
  if (/^a/i.test(time?.[4] ?? "") && hour === 12) hour = 0;
  const date = new Date(Number(year), month, Number(day), hour, Number(time?.[2] ?? 0), Number(time?.[3] ?? 0));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** "Title (Series) (Author)": the author is what the last parentheses hold. */
function splitHeading(heading: string): { title: string; author: string | null } {
  const match = /^(.*\S)\s*\(((?:[^()]|\([^()]*\))+)\)\s*$/.exec(heading);
  return match ? { title: match[1]!, author: match[2]!.trim() } : { title: heading, author: null };
}

function parseEntry(raw: string): Entry | null {
  const lines = raw.replace(/\uFEFF/g, "").split(/\r?\n/);
  while (lines.length > 0 && !lines[0]!.trim()) lines.shift();
  const heading = lines[0]?.trim();
  const details = lines[1]?.trim();
  if (!heading || !details?.startsWith("-")) return null;
  const text = lines.slice(2).join("\n").trim();
  if (!text) return null;
  const place = PLACE.exec(details);
  const start = place ? Number(place[1]) : null;
  // "123-25" is short for "123-125" on old devices.
  let end = place?.[2] ? Number(place[2]) : start;
  if (start !== null && end !== null && end < start) end = Number(String(start).slice(0, -String(end).length) + String(end));
  const kind = details.split("|")[0]!;
  return {
    ...splitHeading(heading),
    text,
    note: "",
    page: Number(PAGE.exec(details)?.[1]) || null,
    start,
    end,
    addedAt: parseClippingDate(details.split("|").pop() ?? ""),
    isNote: NOTE.test(kind) && !HIGHLIGHT.test(kind),
  };
}

const sameBook = (left: Entry, right: Entry) => left.title === right.title && left.author === right.author;
const within = (place: number | null, passage: Entry) =>
  place !== null && passage.start !== null && passage.end !== null && place >= passage.start && place <= passage.end;

/**
 * Every passage, once: marking a passage again to make it longer leaves the
 * first one in the file too. What was written goes with its passage, and is a
 * passage without text when nothing was marked there.
 */
export function parseClippings(content: string): KindlePassage[] {
  const entries = content.split(/^={8,}\s*$/m).map(parseEntry).filter((entry): entry is Entry => entry !== null);
  const kept: Entry[] = [];
  for (const entry of entries.filter(({ isNote }) => !isNote)) {
    const again = kept.findIndex((other) => sameBook(other, entry)
      && (other.start === entry.start || within(entry.start, other) || within(other.start, entry))
      && (entry.text.includes(other.text) || other.text.includes(entry.text)));
    if (again < 0) kept.push(entry);
    else if (entry.text.length >= kept[again]!.text.length) kept[again] = entry;
  }
  for (const written of entries.filter(({ isNote }) => isNote)) {
    const passage = kept.find((other) => !other.isNote && sameBook(other, written)
      && (within(written.start, other) || (written.start === null && written.page !== null && written.page === other.page)));
    if (passage) passage.note = passage.note && passage.note !== written.text ? `${passage.note}\n\n${written.text}` : written.text;
    else if (!kept.some((other) => other.isNote && sameBook(other, written) && other.note === written.text)) kept.push({ ...written, note: written.text, text: "" });
  }
  return kept.map(({ isNote: _isNote, ...passage }) => passage);
}
