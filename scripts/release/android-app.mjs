export const ANDROID_APK = "Lyceum-Android.apk";
/** What installed apps read, always from the latest release. */
export const ANDROID_FEED = "lyceum-android.json";

export function checkAndroidFeed(feed, releaseVersion, file) {
  const parts = /^(\d+)\.(\d{1,3})\.(\d{1,3})$/.exec(feed.version ?? "")?.slice(1).map(Number);
  if (!parts || feed.versionCode !== parts[0] * 1_000_000 + parts[1] * 1_000 + parts[2]) {
    throw new Error(`The Android feed has a wrong version: ${feed.version} (${feed.versionCode})`);
  }
  const address = `https://github.com/Higino-Neto/Lyceum/releases/download/v${releaseVersion}/${ANDROID_APK}`;
  if (feed.apkUrl !== address) throw new Error(`The Android feed points to ${feed.apkUrl}, expected ${address}`);
  if (feed.sizeBytes !== file.size || feed.sha256 !== file.sha256) throw new Error("The Android feed describes another APK");
  if (typeof feed.notes !== "string" || !feed.notes.trim()) throw new Error("The Android feed does not say what changed");
}
