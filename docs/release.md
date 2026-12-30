# Release guide

Lyceum has one global product version. `package.json` is the source of truth, and every stable release uses the matching Git tag and GitHub Release:

```text
package.json  1.9.0
Git tag       v1.9.0
Release       Lyceum 1.9.0
```

The only release publisher is `.github/workflows/main.yml`. It runs for `v*` tags or by manual dispatch with an existing `vX.Y.Z` tag. A push to `main` never publishes a product release.

## Publish a stable version

1. Run the tests and smoke checks.
2. Add the version to `src/features/whats-new/releaseNotes.ts` (English and Portuguese). Give visible changes an `image`: a WebP screenshot in `src/features/whats-new/images/`, at most 1000 px wide, taken with sample books only (`LYCEUM_DEV_USER_DATA=/tmp/x npm run dev`).
3. Update both `package.json` and `package-lock.json` with `npm version 1.9.0 --no-git-tag-version`.
4. Commit the version bump and push it to `main`.
5. In the private `lyceum-mobile` repository, run `bash scripts/release.sh v1.9.0`: it builds and signs the Android app and leaves it in the **draft** of this release.
6. Create the matching tag with `git tag v1.9.0` and push it with `git push origin v1.9.0`.
7. Watch the `Release` workflow. Desktop and Android are always published together: do not create a separate desktop, mobile, or Legacy release.

The converter and page engines are not in the repository: `node scripts/fetch-engines.mjs` downloads the version pinned in `scripts/engines.json` and checks its SHA-256. CI does the same before packaging. To update them, release `lyceum-cli` first and then change the version and the three hashes.

The validation job rejects prerelease-shaped or mismatched tags. The Android app has its own version, and its `versionCode` is `major * 1,000,000 + minor * 1,000 + patch`.

## Build and publication architecture

After validation, Windows, Linux, Android, and Windows Legacy build in parallel. Each job uploads private GitHub Actions artifacts and has no permission or token to publish a Release. The final job runs only after every required job succeeds; it flattens the files, rejects duplicate/empty/wrong-version assets, checks the required filenames, the Android app and the manifests, and generates `SHA256SUMS.txt`.

The publisher completes the draft that already holds the Android app, uploads the validated set, checks the remote asset count, and only then makes it public and marks it Latest. If any step fails, the Release remains a draft and `/releases/latest` is unchanged.

Release notes are in English: `scripts/release/generate-notes.mjs` joins the English text of this version in `releaseNotes.ts`, the English notes of the Android app, GitHub's generated changelog and the download guide.

Two checks stand between the packages and the publication:

- **Quality:** the `gate` check must have passed on the commit of the tag (`scripts/release/require-quality.mjs`). A run still going is waited for, up to 10 minutes.
- **The packaged app opens:** `scripts/release/smoke-packaged.mjs` starts the Windows x64 and Linux apps in an empty profile and loads SQLite, the native modules, the worker and both engines. ARM64 is packaged but not opened. To run it on a local build: `node scripts/release/smoke-packaged.mjs release/<version>/linux-unpacked/lyceum`.

## Desktop updater

Modern Windows x64 consumes `latest.yml`, Windows ARM64 consumes `latest-arm64.yml`, and Linux consumes `latest-linux.yml`. The app reads the current version from the redirect of `/releases/latest` and accepts only stable `vX.Y.Z` tags. It does not use the GitHub REST API, whose anonymous quota (60 requests per hour for each IP address) made update checks fail with 403. Android manifests coexist in the same Release and do not participate in Electron update resolution.

The Windows Legacy build has automatic updates disabled. This prevents Electron 22 on Windows 7/8/8.1 from consuming `latest.yml` and installing the incompatible Windows 10/11 package. Legacy users download a new Legacy installer from the current global Release.

## Windows Legacy compatibility

There is no permanent Legacy branch. `electron-builder.legacy.json5` uses the same application source with Electron 22.3.27, marks the packaged flavor as `legacy`, and produces `Lyceum-<version>-Windows-Legacy-x64-Setup.exe`.

Electron 22 embeds Node 16, while the main dependency lines of `better-sqlite3`, `sharp`, `chokidar`, and `tar` require newer Node versions. The Legacy job therefore installs fixed, API-compatible Node 16 lines before Electron Builder rebuilds native modules against Electron 22's ABI. Changes to main/preload code or these dependencies must be smoke-tested on a real Windows 7/8/8.1 machine. Electron 22 is end-of-life and does not receive current Electron/Chromium security fixes.

The Legacy bundle explicitly targets Chromium 108 and Node 16.17. Its protocol implementation uses the Electron 22 `registerStreamProtocol` API rather than APIs added in Electron 25. After packaging, CI installs the generated NSIS package in a temporary directory and starts it with `LYCEUM_SMOKE_TEST=1`; this creates and migrates SQLite, loads `sharp` and `@napi-rs/canvas`, starts the processing worker, parses a real PDF, and must write a passing report before the installer is accepted.

The same check is the release certification command on a clean Windows 7 SP1 x64 machine:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release\test-windows-legacy.ps1 -Installer ".\Lyceum-1.8.28-Windows-Legacy-x64-Setup.exe"
```

A Legacy installer is supportable only after this command passes on Windows 7 itself. The hosted GitHub runner proves packaging and startup on current Windows, but it is not a substitute for the Windows 7 certification run.

Both desktop flavors retain `contextIsolation: true`, `nodeIntegration: false`, sandboxing, denied popup windows, and navigation restrictions from the shared application code.

## Secrets and signing

`VITE_SUPABASE_URL` and the public Supabase anon key are injected into client builds. Never store a service-role key, AWS secret, JWT signing secret, keystore, certificate private key, or signing password in the repository or client bundle.

The Android signing key is not in GitHub: it stays on the computer that publishes, and the workflow only checks the certificate of the APK (`scripts/release/validate-android-app.mjs`). Losing or changing that key prevents in-place updates, so keep a copy of it somewhere else. Windows/macOS signing can be added later through repository secrets without changing the global release model; macOS is not currently an official CI target.

## Local checks

```bash
node scripts/release/validate-version.mjs v1.9.0
npm run test:run
npm run build
npm run dist:linux
```

Local packages are written below `release/<version>/`. Electron Builder must always run with `--publish never` outside the final GitHub Actions publisher.

## Dry run before a risky release

To build and validate every package (Windows x64/ARM64, Windows Legacy, Linux, Android and the artifact set) from a branch without publishing anything:

```bash
gh workflow run Release --ref <branch> -f dry_run=true
```

The final job only validates; it creates no tag, draft or release. Use it before upgrading Electron, electron-builder or native modules.

## Windows code signing

Windows packages are signed with [Azure Trusted Signing](https://learn.microsoft.com/azure/trusted-signing/) when it is configured, and stay unsigned otherwise. `scripts/release/windows-signing-config.mjs` decides per build, and fails if only some of the values are set.

1. Create a Trusted Signing account and a public-trust certificate profile (identity validation is done by Microsoft).
2. Create an Entra ID app registration with the "Trusted Signing Certificate Profile Signer" role on the account.
3. Add the repository secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET`, and the variables `AZURE_SIGNING_ENDPOINT` (for example `https://eus.codesigning.azure.net/`), `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE` and `AZURE_SIGNING_PUBLISHER` (the certificate's subject name).
4. Run a dry run and check the installers' digital signature before the next tagged release.
