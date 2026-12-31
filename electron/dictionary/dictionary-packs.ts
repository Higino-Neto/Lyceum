import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import electron from "electron";
import {
  PACK_LANGUAGES,
  PACK_MANIFEST_URL,
  isPackLanguage,
  lookupInPack,
  packAssetUrl,
  packCatalogEntries,
  packLanguageFromId,
  parsePackManifest,
  type PackLookupResult,
  type PackManifest,
  type PackManifestItem,
} from "../../src/core/dictionary-packs";
import {
  briefInDefinitions,
  briefInPack,
  DEFINITIONS_ID_PREFIX,
  DEFINITIONS_URL,
  dictionaryFor,
  type BriefRequest,
  type VocabularyDictionary,
  type WordBrief,
} from "../../src/core/dictionary-packs/brief";
import { downloadHttpBuffer, downloadHttpFile } from "../services/http-download";

const { app } = electron;

/** Packs are kept by their language; definitions, by their whole id. */
const installedKey = (id: string) => packLanguageFromId(id) ?? id;

interface InstalledPack {
  lang: string;
  version: string;
  file: string;
  size: number;
  installedAt: string;
}

/**
 * Wiktionary dictionary packs on desktop: downloaded from GitHub Releases into
 * `userData/dictionary-packs/<lang>.db` and opened read-only.
 */
class DictionaryPackManager {
  private manifest: PackManifest | null = null;
  private manifestLoadedAt = 0;
  private readonly databases = new Map<string, Database.Database>();

  private get directory() {
    const directory = path.join(app.getPath("userData"), "dictionary-packs");
    fs.mkdirSync(directory, { recursive: true });
    return directory;
  }

  private get installedPath() {
    return path.join(this.directory, "installed.json");
  }

  private readInstalled(): Record<string, InstalledPack> {
    try {
      return JSON.parse(fs.readFileSync(this.installedPath, "utf-8")) as Record<string, InstalledPack>;
    } catch {
      return {};
    }
  }

  private writeInstalled(installed: Record<string, InstalledPack>) {
    fs.writeFileSync(this.installedPath, JSON.stringify(installed, null, 2));
  }

  isInstalled(lang: string) {
    const pack = this.readInstalled()[lang];
    return Boolean(pack && fs.existsSync(path.join(this.directory, pack.file)));
  }

  /** Cached manifest; refreshed from GitHub at most every 6 hours. */
  async loadManifest(force = false): Promise<PackManifest | null> {
    const cachePath = path.join(this.directory, "manifest.json");
    if (!this.manifest) {
      try {
        this.manifest = parsePackManifest(JSON.parse(fs.readFileSync(cachePath, "utf-8")));
      } catch {
        this.manifest = null;
      }
    }
    if (force || !this.manifest || Date.now() - this.manifestLoadedAt > 6 * 3600_000) {
      try {
        const buffer = await downloadHttpBuffer(PACK_MANIFEST_URL, { maxBytes: 1024 * 1024, headers: { "User-Agent": "Lyceum" } });
        const manifest = parsePackManifest(JSON.parse(buffer.toString("utf-8")));
        if (manifest) {
          this.manifest = manifest;
          fs.writeFileSync(cachePath, JSON.stringify(manifest));
        }
        this.manifestLoadedAt = Date.now();
      } catch (error) {
        console.warn("[DictionaryPacks] manifest refresh failed:", error);
        // Retry on the next catalog read instead of waiting 6 hours.
        this.manifestLoadedAt = 0;
      }
    }
    return this.manifest;
  }

  async catalog() {
    let manifest = this.manifest;
    try {
      manifest = await this.loadManifest();
    } catch {
      // Offline: list packs from the cached manifest (or without sizes).
    }
    return packCatalogEntries(manifest, (lang) => this.isInstalled(lang));
  }

  async download(lang: string, onProgress: (percent: number) => void) {
    if (!isPackLanguage(lang)) throw new Error(`Unknown dictionary pack: ${lang}`);
    const manifest = await this.loadManifest(true);
    const item = manifest?.packs.find((pack) => pack.lang === lang);
    if (!manifest || !item) throw new Error("Dictionary pack catalog unavailable");

    await this.install(lang, item, manifest.version, packAssetUrl(manifest.version, item.file), onProgress);
  }

  private readonly downloads = new Map<string, Promise<void>>();

  /** One download of each at a time: asking again waits for the same one. */
  private install(lang: string, item: PackManifestItem, version: string, url: string, onProgress: (percent: number) => void): Promise<void> {
    const running = this.downloads.get(lang) ?? this.downloadPack(lang, item, version, url, onProgress).finally(() => this.downloads.delete(lang));
    this.downloads.set(lang, running);
    return running;
  }

  private async downloadPack(lang: string, item: PackManifestItem, version: string, url: string, onProgress: (percent: number) => void): Promise<void> {
    const target = path.join(this.directory, item.file);
    const partial = `${target}.part`;
    try {
      const result = await downloadHttpFile(url, partial, { onProgress });
      if (item.size && result.bytes !== item.size) throw new Error(`Incomplete download (${result.bytes}/${item.size} bytes)`);
      if (item.sha256 && result.sha256 !== item.sha256) throw new Error("Checksum mismatch");
      this.close(lang);
      fs.renameSync(partial, target);
    } finally {
      fs.rmSync(partial, { force: true });
    }
    const installed = this.readInstalled();
    installed[lang] = { lang, version, file: item.file, size: item.size, installedAt: new Date().toISOString() };
    this.writeInstalled(installed);
  }

  private definitions: PackManifest | null = null;

  private async loadDefinitions(): Promise<PackManifest | null> {
    if (!this.definitions) {
      try {
        const buffer = await downloadHttpBuffer(`${DEFINITIONS_URL}/definitions.json`, { maxBytes: 1024 * 1024, headers: { "User-Agent": "Lyceum" } });
        const raw = JSON.parse(buffer.toString("utf-8")) as Partial<PackManifest>;
        const packs = (raw.packs ?? []).filter(({ file, lang }) => file === `${lang}-definitions.db`);
        this.definitions = { schema: 1, version: String(raw.version ?? ""), packs };
      } catch (error) {
        console.warn("[DictionaryPacks] definitions unavailable:", error);
      }
    }
    return this.definitions;
  }

  /** The dictionaries that explain words of these languages in `target`. */
  async vocabularyDictionaries(langs: string[], target: string): Promise<VocabularyDictionary[]> {
    const wanted = langs.flatMap((lang) => {
      const found = dictionaryFor(lang, target, PACK_LANGUAGES);
      return found ? [{ lang, ...found }] : [];
    });
    const missing = wanted.filter(({ id }) => !this.isInstalled(installedKey(id)));
    const [packs, definitions] = await Promise.all([
      missing.some((one) => !one.definitions) ? this.loadManifest() : null,
      missing.some((one) => one.definitions) ? this.loadDefinitions() : null,
    ]);
    return wanted.map(({ id, lang, definitions: defines }) => ({
      id, lang,
      installed: !missing.some((one) => one.id === id),
      size: (defines ? definitions : packs)?.packs.find((pack) => pack.lang === lang)?.size ?? 0,
    }));
  }

  async downloadDefinitions(id: string, onProgress: (percent: number) => void) {
    const lang = id.slice(DEFINITIONS_ID_PREFIX.length);
    const manifest = await this.loadDefinitions();
    const item = manifest?.packs.find((pack) => pack.lang === lang);
    if (!manifest || !item) throw new Error("Definitions unavailable");
    await this.install(id, item, manifest.version, `${DEFINITIONS_URL}/${item.file}`, onProgress);
  }

  /** What each word means, in the order asked; null for the ones no installed dictionary has. */
  async briefs(requests: BriefRequest[], target: string): Promise<Array<WordBrief | null>> {
    const found: Array<WordBrief | null> = [];
    for (const [index, request] of requests.entries()) {
      // The app stays free between a few words and the next.
      if (index > 0 && index % 25 === 0) await new Promise((resolve) => { setImmediate(resolve); });
      const dictionary = dictionaryFor(request.lang, target, PACK_LANGUAGES);
      const database = dictionary && this.open(installedKey(dictionary.id));
      if (!database) {
        found.push(null);
        continue;
      }
      const run = { all: async (sql: string, params: Array<string | number>) => database.prepare(sql).all(...params) as Record<string, unknown>[] };
      found.push(dictionary.definitions
        ? await briefInDefinitions(run, request)
        : await briefInPack(run, (bytes) => zlib.inflateRawSync(bytes).toString("utf-8"), request, target));
    }
    return found;
  }

  delete(lang: string) {
    const installed = this.readInstalled();
    const pack = installed[lang];
    this.close(lang);
    if (pack) fs.rmSync(path.join(this.directory, pack.file), { force: true });
    delete installed[lang];
    this.writeInstalled(installed);
    return true;
  }

  private open(lang: string) {
    let database = this.databases.get(lang);
    if (database) return database;
    const pack = this.readInstalled()[lang];
    if (!pack) return null;
    const file = path.join(this.directory, pack.file);
    if (!fs.existsSync(file)) return null;
    database = new Database(file, { readonly: true, fileMustExist: true });
    this.databases.set(lang, database);
    return database;
  }

  private close(lang: string) {
    this.databases.get(lang)?.close();
    this.databases.delete(lang);
  }

  closeAll() {
    for (const lang of [...this.databases.keys()]) this.close(lang);
  }

  async lookup(word: string, lang: string, target: string, lemmaHint?: string | null): Promise<PackLookupResult> {
    const database = this.open(lang);
    if (!database) return { found: false, query: word, lang, target, entries: [] };
    return lookupInPack(
      { all: async (sql, params) => database.prepare(sql).all(...params) as Record<string, unknown>[] },
      (bytes) => zlib.inflateRawSync(bytes).toString("utf-8"),
      { word, lang, target, lemmaHint },
    );
  }
}

export const dictionaryPackManager = new DictionaryPackManager();
