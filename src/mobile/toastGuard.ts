import toast from "react-hot-toast";
import { translate } from "../i18n";

/** Raw browser/network wording that must never reach the reader. */
const RAW_NETWORK = /failed to fetch|load failed|networkerror|network request failed|fetch failed|err_internet|err_name_not_resolved|typeerror: failed/i;

export function friendlyMessage(message: unknown): unknown {
  if (typeof message !== "string" || !RAW_NETWORK.test(message)) return message;
  return navigator.onLine === false ? translate("mobile:m3.errors.offline") : translate("mobile:auth.networkFailed");
}

let installed = false;

/**
 * Every error toast on the phone goes through here: a bare "Failed to fetch"
 * from fetch/Supabase becomes a sentence in the reader's language.
 */
export function installToastGuard() {
  if (installed) return;
  installed = true;
  const original = toast.error.bind(toast);
  toast.error = ((message: Parameters<typeof toast.error>[0], options?: Parameters<typeof toast.error>[1]) =>
    original(friendlyMessage(message) as Parameters<typeof toast.error>[0], options)) as typeof toast.error;
}
