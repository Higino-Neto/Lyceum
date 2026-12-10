# Device QA loop (Lyceum Dev)

Tools for testing Lyceum Mobile on a USB-connected Android phone without
touching the installed release app.

- `cd android && ./gradlew assembleDev` builds `com.higino.lyceum.mobile.dev`
  ("Lyceum Dev", amber icon). It installs side by side with the release app,
  keeps its own data, skips OTA bundles and is the only build with WebView
  debugging enabled.
- `node scripts/mobile-device/run.mjs --label <name>` runs the main flows
  (cold start, library scroll, open/reopen a PDF, PDF scroll, pinch, memory)
  over the WebView DevTools socket and writes `metrics.json` plus screenshots
  to `~/dev/lyceum-parity/mobile-runs/<timestamp>-<name>/`. `--legacy` targets
  the 1.x UI.
- `node scripts/mobile-device/seed-legacy.mjs` copies the books from
  `Download/LyceumTest` into the dev build's private storage (legacy UI only).

Set `ANDROID_SERIAL` when more than one device is connected.
