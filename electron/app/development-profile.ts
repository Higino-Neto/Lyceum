/** The profile of a Lyceum that runs from the source code, apart from the installed one. */
import path from "node:path";

export const DEVELOPMENT_PROFILE = "lyceum-dev";

/**
 * Where a build from the source keeps its data, or null to leave Electron's
 * choice alone. The code under development may change the database in ways the
 * installed Lyceum cannot open, so it never uses the real library.
 * LYCEUM_DEV_USER_DATA picks another folder, for a throwaway test.
 */
export function developmentProfile(options: {
  packaged: boolean;
  appData: string;
  override?: string;
  /** --user-data-dir was given: whoever launched it already chose. */
  chosen?: boolean;
}): string | null {
  if (options.packaged) return null;
  if (options.override && path.isAbsolute(options.override)) return options.override;
  return options.chosen ? null : path.join(options.appData, DEVELOPMENT_PROFILE);
}
