#!/usr/bin/env bash
# Builds the web bundle, syncs Capacitor and installs the side-by-side
# "Lyceum Dev" APK on the connected device. Needs ANDROID_HOME (or
# android/local.properties) and a JDK 21 in JAVA_HOME.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ "${SKIP_WEB:-0}" != "1" ]]; then
  npx vite build --config vite.mobile.config.ts --logLevel warn
  npx cap sync android > /dev/null
fi
(cd android && bash ./gradlew assembleDev --console=plain -q)
adb ${ANDROID_SERIAL:+-s "$ANDROID_SERIAL"} install -r android/app/build/outputs/apk/dev/app-dev.apk
