import {
  canRequestPackageInstalls,
  downloadAndInstallApk,
  getInstalledAppVersion,
  openInstallPermissionSettings,
  supportsNativeApkUpdater,
  type AppUpdaterDownloadProgress,
  type InstalledAppVersion,
} from "./appUpdaterBridge";
import { translate } from "../i18n";
import { fetchLatestMobileReleaseJson, fetchWithTimeout, MobileReleaseError } from "./githubReleaseResolver";

export interface NativeApkUpdateManifest {
  version: string;
  versionCode: number;
  apkUrl: string;
  notes?: string;
  sha256?: string;
  sizeBytes?: number;
  publishedAt?: string;
  minSdk?: number;
  mandatory?: boolean;
}

export type NativeApkUpdateStatus =
  | "unsupported"
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "not-published"
  | "permission-required"
  | "downloading"
  | "installing"
  | "error";

export interface NativeApkUpdateState {
  status: NativeApkUpdateStatus;
  installed?: InstalledAppVersion;
  manifest?: NativeApkUpdateManifest;
  checkedAt?: string;
  progress?: AppUpdaterDownloadProgress;
  error?: string;
  /** The failure is temporary; the app retries on its own. */
  retryable?: boolean;
}

const NATIVE_APK_MANIFEST_URL =
  import.meta.env.VITE_MOBILE_APK_UPDATE_MANIFEST_URL?.trim();

export function isNewerVersionCode(remoteVersionCode: number, installedVersionCode: number) {
  return Number.isFinite(remoteVersionCode)
    && Number.isFinite(installedVersionCode)
    && remoteVersionCode > installedVersionCode;
}

export function parseNativeApkManifest(value: unknown): NativeApkUpdateManifest {
  if (!value || typeof value !== "object") {
    throw new Error(translate("mobile:updater.manifestInvalid"));
  }

  const record = value as Partial<NativeApkUpdateManifest>;
  if (!record.version || typeof record.version !== "string") {
    throw new Error(translate("mobile:updater.manifestNoVersion"));
  }
  const versionCode = Number(record.versionCode);
  if (!Number.isSafeInteger(versionCode) || versionCode <= 0) {
    throw new Error(translate("mobile:updater.manifestNoVersionCode"));
  }
  if (!record.apkUrl || typeof record.apkUrl !== "string") {
    throw new Error(translate("mobile:updater.manifestNoApkUrl"));
  }
  if (!record.apkUrl.startsWith("https://")) {
    throw new Error(translate("mobile:updater.manifestHttpsRequired"));
  }

  const sizeBytes = Number(record.sizeBytes);
  const minSdk = Number(record.minSdk);
  const sha256 = typeof record.sha256 === "string" ? record.sha256.trim().toLowerCase() : undefined;
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error(translate("mobile:updater.manifestBadSha"));
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > 512 * 1024 * 1024) {
    throw new Error(translate("mobile:updater.manifestBadSize"));
  }

  return {
    version: record.version,
    versionCode,
    apkUrl: record.apkUrl,
    notes: typeof record.notes === "string" ? record.notes : undefined,
    sha256,
    sizeBytes,
    publishedAt: typeof record.publishedAt === "string" ? record.publishedAt : undefined,
    minSdk: Number.isFinite(minSdk) ? minSdk : undefined,
    mandatory: Boolean(record.mandatory),
  };
}

export async function fetchNativeApkUpdateManifest() {
  if (!NATIVE_APK_MANIFEST_URL) {
    return parseNativeApkManifest(await fetchLatestMobileReleaseJson("lyceum-mobile-latest.json"));
  }
  if (!NATIVE_APK_MANIFEST_URL.startsWith("https://")) {
    throw new Error(translate("mobile:updater.manifestHttpsRequired"));
  }
  const response = await fetchWithTimeout(`${NATIVE_APK_MANIFEST_URL}?t=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new MobileReleaseError(translate("mobile:updater.checkFailed"), "HTTP");
  return parseNativeApkManifest(await response.json());
}

export async function checkNativeApkUpdate(): Promise<NativeApkUpdateState> {
  if (!supportsNativeApkUpdater()) {
    return {
      status: "unsupported",
      error: translate("mobile:updater.androidOnly"),
    };
  }

  try {
    const installed = await getInstalledAppVersion();
    const manifest = await fetchNativeApkUpdateManifest();
    const checkedAt = new Date().toISOString();

    if (manifest.minSdk && installed.sdkInt && manifest.minSdk > installed.sdkInt) {
      return {
        status: "error",
        installed,
        manifest,
        checkedAt,
        error: translate("mobile:updater.requiresApi", { api: manifest.minSdk }),
      };
    }

    if (!isNewerVersionCode(manifest.versionCode, installed.versionCode)) {
      return { status: "not-available", installed, manifest, checkedAt };
    }

    return { status: "available", installed, manifest, checkedAt };
  } catch (error) {
    if (error instanceof MobileReleaseError && error.code === "NOT_PUBLISHED") {
      return {
        status: "not-published",
        checkedAt: new Date().toISOString(),
        error: error.message,
      };
    }
    return {
      status: "error",
      checkedAt: new Date().toISOString(),
      error: describeUpdateError(error),
      retryable: isRetryableUpdateError(error),
    };
  }
}

/** True for failures that fix themselves (no network, DNS, timeouts, rate limits). */
export function isRetryableUpdateError(error: unknown) {
  return error instanceof MobileReleaseError
    ? ["OFFLINE", "NETWORK", "TIMEOUT", "RATE_LIMIT", "HTTP"].includes(error.code)
    : error instanceof TypeError;
}

/** A sentence for people, never a raw "Failed to fetch". */
export function describeUpdateError(error: unknown) {
  if (error instanceof MobileReleaseError) {
    if (error.code === "OFFLINE" || error.code === "NETWORK") return translate("mobile:m3.errors.updateOffline");
    if (error.code === "TIMEOUT") return translate("mobile:m3.errors.updateSlow");
    if (error.code === "RATE_LIMIT" || error.code === "HTTP") return translate("mobile:m3.errors.updateBusy");
    return error.message;
  }
  if (error instanceof TypeError) return translate("mobile:m3.errors.updateOffline");
  return translate("mobile:updater.checkFailed");
}

export async function installNativeApkUpdate(
  manifest: NativeApkUpdateManifest,
  onProgress: (progress: AppUpdaterDownloadProgress) => void,
): Promise<NativeApkUpdateState> {
  if (!supportsNativeApkUpdater()) {
    return {
      status: "unsupported",
      manifest,
      error: translate("mobile:updater.androidOnly"),
    };
  }

  const hasInstallPermission = await canRequestPackageInstalls();
  if (!hasInstallPermission) {
    return { status: "permission-required", manifest };
  }

  try {
    await downloadAndInstallApk(
      {
        url: manifest.apkUrl,
        sha256: manifest.sha256,
        sizeBytes: manifest.sizeBytes,
        fileName: `lyceum-${manifest.version}.apk`,
      },
      onProgress,
    );
    return { status: "installing", manifest };
  } catch (error) {
    return {
      status: "error",
      manifest,
      error: error instanceof TypeError || /failed to fetch|network/i.test(String(error)) ? describeUpdateError(error) : error instanceof Error ? error.message : String(error),
    };
  }
}

export { openInstallPermissionSettings };
