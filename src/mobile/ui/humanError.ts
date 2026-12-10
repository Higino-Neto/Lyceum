import { translate } from "../../i18n";

/**
 * One human sentence for any failure. Raw technical text ("Failed to fetch",
 * stack traces, HTTP codes) is never shown to people.
 */
export type ErrorKind = "offline" | "timeout" | "permission" | "notFound" | "storageFull" | "tooLarge" | "server" | "auth" | "unknown";

export function classifyError(error: unknown): ErrorKind {
  const text = error instanceof Error ? `${error.name} ${error.message} ${(error as { code?: string }).code ?? ""}` : String(error ?? "");
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  if (/failed to fetch|networkerror|network request|unable to resolve host|err_internet|err_name_not_resolved|enotfound|offline|no address associated/i.test(text)) return "offline";
  if (/timeout|timed out|abort/i.test(text)) return "timeout";
  if (/permission|denied|securityexception|no_access|eacces|not allowed/i.test(text)) return "permission";
  if (/not ?found|enoent|file_not_found|no such file|unavailable/i.test(text)) return "notFound";
  if (/enospc|no space|quota|disk full|storage full/i.test(text)) return "storageFull";
  if (/too large|exceeds|413/i.test(text)) return "tooLarge";
  if (/jwt|auth|session|invalid login|401|403/i.test(text)) return "auth";
  if (/\b5\d\d\b|server|rate limit|429/i.test(text)) return "server";
  return "unknown";
}

export function humanizeError(error: unknown): string {
  return translate(`mobile:m3.errors.${classifyError(error)}`);
}
