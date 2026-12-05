/**
 * Where this copy of Lyceum came from. Store builds (Flathub, Snap Store,
 * Microsoft Store) are updated by the store itself: the built-in updater and
 * anything that rewrites desktop integration must stay off there, both because
 * the stores forbid self-updating apps and because the sandbox would block it.
 */
export type DistributionChannel = "github" | "flathub" | "snap" | "microsoft-store";

export function detectDistributionChannel(
  env: Readonly<Record<string, string | undefined>> = process.env,
  windowsStore: boolean = Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore),
): DistributionChannel {
  if (env.FLATPAK_ID) return "flathub";
  if (env.SNAP && env.SNAP_NAME) return "snap";
  if (windowsStore) return "microsoft-store";
  return "github";
}

export function isStoreDistribution(channel: DistributionChannel = detectDistributionChannel()): boolean {
  return channel !== "github";
}
