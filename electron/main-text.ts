/**
 * Text the main process writes itself (dialogs, errors shown as they are).
 * It cannot reach the renderer's translations: Portuguese for who uses the app
 * in it, English for everybody else, as the interface falls back to.
 */
let portuguese = false;

/** Starts as the language of the system; the renderer then says which one it uses. */
export function setMainTextLanguage(language: string): void {
  portuguese = /^pt\b/i.test(language);
}

export function say(english: string, inPortuguese: string): string {
  return portuguese ? inPortuguese : english;
}
