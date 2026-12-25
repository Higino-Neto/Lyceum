import fs from "node:fs";
import path from "node:path";
import { DEFAULT_METADATA_SETTINGS, type MetadataSettings } from "./metadata-service";

export interface MetadataPreferences extends MetadataSettings {
  /** The key itself never leaves the main process. */
  hasGoogleBooksKey: boolean;
}
export interface MetadataPreferencesInput extends Partial<MetadataSettings> { googleBooksKey?: string }

interface Secrets { isEncryptionAvailable(): boolean; encryptString(text: string): Buffer; decryptString(data: Buffer): string }
interface Stored extends Partial<MetadataSettings> { googleBooksKey?: string }

export function createMetadataSettings(file: string, secrets: Secrets) {
  const read = (): Stored => {
    try {
      const value = JSON.parse(fs.readFileSync(file, "utf8")) as Stored;
      return value && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  };
  const get = (): MetadataSettings => {
    const stored = read();
    return Object.fromEntries(Object.entries(DEFAULT_METADATA_SETTINGS)
      .map(([key, value]) => [key, typeof stored[key as keyof MetadataSettings] === "boolean" ? stored[key as keyof MetadataSettings] : value])) as unknown as MetadataSettings;
  };
  const preferences = (): MetadataPreferences => ({ ...get(), hasGoogleBooksKey: Boolean(read().googleBooksKey) });
  return {
    get,
    preferences,
    googleBooksKey(): string | undefined {
      const stored = read().googleBooksKey;
      if (!stored) return undefined;
      try { return secrets.decryptString(Buffer.from(stored, "base64")) || undefined; } catch { return undefined; }
    },
    save(input: MetadataPreferencesInput): MetadataPreferences {
      const next: Stored = { ...read() };
      for (const key of Object.keys(DEFAULT_METADATA_SETTINGS) as Array<keyof MetadataSettings>) {
        if (typeof input[key] === "boolean") next[key] = input[key];
      }
      if (typeof input.googleBooksKey === "string") {
        const key = input.googleBooksKey.trim();
        if (!key) delete next.googleBooksKey;
        else if (secrets.isEncryptionAvailable()) next.googleBooksKey = secrets.encryptString(key).toString("base64");
        else throw new Error("SECURE_STORAGE_UNAVAILABLE");
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2), "utf8");
      fs.renameSync(`${file}.tmp`, file);
      return preferences();
    },
  };
}
export type MetadataSettingsStore = ReturnType<typeof createMetadataSettings>;
