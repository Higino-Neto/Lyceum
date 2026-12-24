/**
 * Finds the desktop update feed without the GitHub REST API.
 *
 * The API allows 60 anonymous requests per hour for each IP address, shared
 * with every other program and person behind it; past that it answers 403 and
 * no update could be found. The public release pages have no such quota:
 * `/releases/latest` redirects to the tag of the current release, which the
 * release workflow only publishes with every platform's metadata in place.
 */
const REPOSITORY_URL = "https://github.com/Higino-Neto/Lyceum";
const REQUEST_TIMEOUT_MS = 15_000;

export type UpdateCheckErrorCode = "offline" | "check-failed";

export class UpdateCheckError extends Error {
  constructor(readonly code: UpdateCheckErrorCode, message: string) {
    super(message);
    this.name = "UpdateCheckError";
  }
}

export function desktopUpdateChannel(platform: NodeJS.Platform, arch: string) {
  return platform === "win32" && arch === "arm64" ? "latest-arm64" : "latest";
}

/** Feed URL for a redirect target such as ".../releases/tag/v1.28.0". */
export function feedUrlFromReleaseLocation(location: string | null): string | null {
  const tag = location?.match(/\/releases\/tag\/(v\d+\.\d+\.\d+)$/)?.[1];
  return tag ? `${REPOSITORY_URL}/releases/download/${tag}` : null;
}

export async function resolveDesktopFeedUrl(fetchImpl: typeof fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(`${REPOSITORY_URL}/releases/latest`, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new UpdateCheckError("offline", `GitHub is unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const feedUrl = feedUrlFromReleaseLocation(response.headers.get("location"));
  if (!feedUrl) {
    throw new UpdateCheckError("check-failed", `GitHub answered ${response.status} without a desktop release`);
  }
  return feedUrl;
}

/** Errors of electron-updater, which reports Chromium's "net::ERR_…" names. */
export function classifyCheckError(error: unknown): UpdateCheckErrorCode {
  if (error instanceof UpdateCheckError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  return /net::ERR_(INTERNET|NAME|NETWORK|CONNECTION|ADDRESS|TIMED_OUT|PROXY)|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONN/.test(message)
    ? "offline"
    : "check-failed";
}
