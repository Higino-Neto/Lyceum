#!/bin/sh
# Electron keeps its single-instance lock in TMPDIR; a per-app path inside
# XDG_RUNTIME_DIR lets a second launch (e.g. opening a book from the file
# manager) reach the running window instead of starting a new app.
export TMPDIR="${XDG_RUNTIME_DIR}/app/${FLATPAK_ID}"
# Native Wayland when the session has it, X11 otherwise (fallback-x11).
export ELECTRON_OZONE_PLATFORM_HINT="${ELECTRON_OZONE_PLATFORM_HINT:-auto}"
exec zypak-wrapper /app/lyceum/lyceum "$@"
