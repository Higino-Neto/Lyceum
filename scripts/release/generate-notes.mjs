import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ANDROID_APK } from "./android-app.mjs";
import { assertStableVersion, readProductVersion, rootDir } from "./release-config.mjs";

const version = process.argv[2] || readProductVersion();
const outputPath = path.resolve(process.argv[3] || "release-notes.md");
const changelogPath = process.argv[4];
assertStableVersion(version);

const changelog = changelogPath
  ? readFileSync(path.resolve(changelogPath), "utf8").trim()
  : "See the automatically generated GitHub changelog for this version.";

/** The notes of the "What's new" window, in English. Its screenshots are only for the app. */
async function whatsNew() {
  const source = readFileSync(path.join(rootDir, "src/features/whats-new/releaseNotes.ts"), "utf8")
    .replace(/^import (\w+) from ".*\.webp";$/gm, 'const $1 = "";');
  const folder = mkdtempSync(path.join(os.tmpdir(), "lyceum-notes-"));
  try {
    const file = path.join(folder, "notes.ts");
    writeFileSync(file, source);
    const { RELEASE_NOTES } = await import(pathToFileURL(file).href);
    const release = RELEASE_NOTES.find((note) => note.version === version);
    if (!release) throw new Error(`src/features/whats-new/releaseNotes.ts says nothing about ${version}`);
    return release.items.map((item) => `- ${item.text.en}`).join("\n");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const android = process.argv[5] ? JSON.parse(readFileSync(path.resolve(process.argv[5]), "utf8")) : null;

const notes = `# Lyceum ${version}

## What's new on the computer

${await whatsNew()}
${android ? `
## What's new on Android (${android.version})

${android.notes.trim()}
` : ""}
${changelog}

## Downloads

### Windows 10/11

| File | Architecture |
|---|---|
| \`Lyceum-${version}-Windows-x64-Setup.exe\` | x64 |
| \`Lyceum-${version}-Windows-arm64-Setup.exe\` | ARM64 |

### Windows 7/8/8.1 — Legacy

| File | Architecture |
|---|---|
| \`Lyceum-${version}-Windows-Legacy-x64-Setup.exe\` | x64 |

> The Legacy build uses Electron 22 for compatibility with older Windows versions. This runtime is end-of-life upstream and does not receive current Electron/Chromium security fixes. Automatic updates are disabled for this build to prevent it from installing the incompatible modern package.

### Linux

| File | Recommended for |
|---|---|
| \`Lyceum-${version}-Linux-x86_64.AppImage\` | Generic Linux distributions |
| \`Lyceum-${version}-Linux-x86_64.deb\` | Debian, Ubuntu and derivatives |
| \`Lyceum-${version}-Linux-x86_64.rpm\` | Fedora, RHEL and derivatives |

### Android

| File | For |
|---|---|
| \`${ANDROID_APK}\` | Every phone and tablet with Android 7 or newer |

> Still on the app before 2.0? The new one is a separate app: install it with the file above and sign in with the same account.

Verify downloaded files against \`SHA256SUMS.txt\`.

## System requirements

- Windows 10/11 for the recommended desktop build.
- Windows 7/8/8.1 for the compatibility-limited Legacy build.
- A 64-bit x86 Linux distribution for the Linux packages.
- Android 7.0 (API 24) or newer for Android.
`;

writeFileSync(outputPath, notes);
console.log(`Wrote release notes to ${outputPath}`);
