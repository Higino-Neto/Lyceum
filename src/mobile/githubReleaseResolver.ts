const GITHUB_RELEASES_API = "https://api.github.com/repos/Higino-Neto/Lyceum/releases?per_page=50";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { translate } from "../i18n";

const RELEASES_CACHE_KEY = "lyceum-mobile-releases-cache";
const RELEASES_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const DEFAULT_TIMEOUT_MS = 15_000;

type GitHubReleaseAsset = {
  name?: unknown;
  browser_download_url?: unknown;
};

type GitHubRelease = {
  draft?: unknown;
  tag_name?: unknown;
  published_at?: unknown;
  assets?: unknown;
};

export class MobileReleaseError extends Error {
  constructor(
    message: string,
    readonly code: "OFFLINE" | "TIMEOUT" | "HTTP" | "INVALID_RESPONSE" | "NOT_PUBLISHED" | "NETWORK" | "RATE_LIMIT",
  ) {
    super(message);
    this.name = "MobileReleaseError";
  }
}

let releasesRequest: Promise<unknown> | null = null;

function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function releaseTimestamp(release: GitHubRelease) {
  const value = typeof release.published_at === "string" ? Date.parse(release.published_at) : 0;
  return Number.isFinite(value) ? value : 0;
}

export function findLatestMobileReleaseAsset(value: unknown, assetName: string) {
  if (!Array.isArray(value)) {
    throw new MobileReleaseError(translate("mobile:updater.githubInvalidResponse"), "INVALID_RESPONSE");
  }

  const releases = (value as GitHubRelease[])
    .filter((release) => release && release.draft !== true)
    .filter((release) => typeof release.tag_name === "string" && /^v\d+\.\d+\.\d+$/.test(release.tag_name))
    .sort((left, right) => releaseTimestamp(right) - releaseTimestamp(left));

  for (const release of releases) {
    if (!Array.isArray(release.assets)) continue;
    const asset = (release.assets as GitHubReleaseAsset[]).find((candidate) => candidate?.name === assetName);
    if (typeof asset?.browser_download_url === "string" && asset.browser_download_url.startsWith("https://")) {
      return asset.browser_download_url;
    }
  }

  throw new MobileReleaseError(
    translate("mobile:updater.githubNotPublished"),
    "NOT_PUBLISHED",
  );
}

/** Classifies low-level failures ("Failed to fetch", DNS, TLS) as network errors. */
export function classifyNetworkError(error: unknown): MobileReleaseError {
  if (error instanceof MobileReleaseError) return error;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/abort|timeout|timed out/i.test(text)) return new MobileReleaseError(translate("mobile:updater.timeout"), "TIMEOUT");
  return new MobileReleaseError(translate("mobile:updater.offline"), "NETWORK");
}

/**
 * GET with a timeout. On Android it goes through native HTTP, which follows
 * GitHub's asset redirects without CORS restrictions (the WebView `fetch`
 * failed there with a bare "Failed to fetch").
 */
export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  if (!isOnline()) {
    throw new MobileReleaseError(translate("mobile:updater.offline"), "OFFLINE");
  }

  if (Capacitor.isNativePlatform() && (!init.method || init.method === "GET")) {
    try {
      const headers = Object.fromEntries(new Headers(init.headers).entries());
      const response = await CapacitorHttp.get({ url: input, headers, responseType: "text", connectTimeout: timeoutMs, readTimeout: timeoutMs });
      const body = typeof response.data === "string" ? response.data : JSON.stringify(response.data);
      return new Response(body, { status: response.status, headers: response.headers });
    } catch (error) {
      throw classifyNetworkError(error);
    }
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new MobileReleaseError(translate("mobile:updater.timeout"), "TIMEOUT");
    }
    throw classifyNetworkError(error);
  } finally {
    window.clearTimeout(timer);
  }
}

function readReleasesCache(): unknown | null {
  try {
    const cached = JSON.parse(localStorage.getItem(RELEASES_CACHE_KEY) || "null") as { at: number; releases: unknown } | null;
    if (cached && Date.now() - cached.at < RELEASES_CACHE_MAX_AGE_MS) return cached.releases;
  } catch {
    /* ignore */
  }
  return null;
}

function writeReleasesCache(releases: unknown) {
  try {
    localStorage.setItem(RELEASES_CACHE_KEY, JSON.stringify({ at: Date.now(), releases }));
  } catch {
    /* ignore */
  }
}

async function fetchJson(url: string, attempts = 2): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetchWithTimeout(url, {
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" },
      });
      if (response.status === 403 || response.status === 429) {
        throw new MobileReleaseError(translate("mobile:updater.checkFailed"), "RATE_LIMIT");
      }
      if (!response.ok) {
        throw new MobileReleaseError(translate("mobile:updater.checkFailed"), "HTTP");
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      if (error instanceof MobileReleaseError && ["OFFLINE", "NOT_PUBLISHED", "INVALID_RESPONSE", "RATE_LIMIT"].includes(error.code)) {
        break;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(translate("mobile:updater.checkFailed"));
}

export async function resolveLatestMobileReleaseAsset(assetName: string) {
  if (!releasesRequest) {
    // The last good answer is reused when GitHub is unreachable or rate limited.
    releasesRequest = fetchJson(GITHUB_RELEASES_API)
      .then((releases) => { writeReleasesCache(releases); return releases; })
      .catch((error: unknown) => {
        const cached = readReleasesCache();
        if (cached) return cached;
        throw error;
      })
      .finally(() => {
      window.setTimeout(() => { releasesRequest = null; }, 60_000);
    });
  }
  const releases = await releasesRequest;
  return findLatestMobileReleaseAsset(releases, assetName);
}

export async function fetchLatestMobileReleaseJson(assetName: string) {
  const assetUrl = await resolveLatestMobileReleaseAsset(assetName);
  const response = await fetchWithTimeout(`${assetUrl}?t=${Date.now()}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new MobileReleaseError(translate("mobile:updater.checkFailed"), "HTTP");
  }
  return response.json() as Promise<unknown>;
}
