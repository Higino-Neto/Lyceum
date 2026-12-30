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

`com.higino.lyceum.mobile` was a Capacitor app in this repository. It stopped at 1.35.0 and its last over-the-air bundle, which tells its users about the new app, was published with 1.37.0. Installed copies look for that bundle in the last 50 releases, so do not delete the 1.36.0 and 1.37.0 releases. The code was removed after 1.37.0 and stays in the Git history.
