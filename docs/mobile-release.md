# Android releases and updates

The Android app is developed in the private `lyceum-mobile` repository and published in the same GitHub Release as the desktop app. It has its own version number; the release has only one tag, `vX.Y.Z`.

## Assets

```text
Lyceum-Android.apk     the app, for every phone and tablet with Android 7 or newer
lyceum-android.json    version, address, size and SHA-256, and what changed in five languages
```

Both names are fixed, so `releases/latest/download/…` always leads to the newest ones: the site and the installed apps use those addresses.

## How it gets into a release

`scripts/release.sh vX.Y.Z` in `lyceum-mobile` builds the app, signs it and uploads both files to the draft of that release. When the tag arrives, the `android-app` job of the workflow downloads them and checks the certificate, the package, the version, the size and the hash (`scripts/release/validate-android-app.mjs`). Without them, nothing is published.

An installed app only accepts an update with the same package (`com.higino.lyceum.app`), a higher `versionCode` and the same signing key. The key is only on the computer that publishes: keep a copy of it elsewhere.

## The app before 2.0

`com.higino.lyceum.mobile`, built from `src/mobile` and `android/`, stopped at 1.35.0. It still updates its pages over the air, and from 1.36.0 on they tell its users about the new app. The job `build-previous-android` publishes that bundle (`lyceum-mobile-ota.json` and `Lyceum-<version>-Android-OTA.zip`). Installed copies look for it in the last 50 releases, so the job, `src/mobile` and `android/` can be removed later.

## OTA signing

Every OTA manifest (`lyceum-mobile-ota.json`) carries an Ed25519 signature of its version, URL and checksum. The app installs a bundle only when that signature matches `OTA_SIGNING_PUBLIC_KEY` in `src/mobile/otaSignature.ts`, so a tampered manifest or release asset cannot push code to phones.

- The Release workflow signs with the `MOBILE_OTA_SIGNING_KEY` secret (an Ed25519 PKCS#8 PEM key). `scripts/prepare-mobile-ota.mjs` fails in CI without it, and `scripts/release/validate-artifacts.mjs` refuses to publish a manifest that does not verify against the key in the app source.
- To rotate the key, generate a new pair, update the secret and `OTA_SIGNING_PUBLIC_KEY`, and ship a release. Phones on older versions then stop accepting OTA bundles and update through the signed APK instead.
