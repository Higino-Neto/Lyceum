#!/bin/sh
# Runs after installing or upgrading Lyceum (deb/rpm). Replaces
# electron-builder's default after-install script, so it must also do what
# that script did: link the binary into PATH and make chrome-sandbox SUID.
# Without the SUID bit Electron refuses to start on distros that restrict
# unprivileged user namespaces (e.g. Ubuntu 24.04+), so the app never opens.
# It also refreshes the desktop integration so file managers pick up the
# .desktop MIME associations (PDF, EPUB) and list Lyceum as a recommended app.

APP_DIR='/opt/Lyceum'
BIN_LINK='/usr/bin/lyceum'

if command -v update-alternatives >/dev/null 2>&1; then
  # Drop a plain symlink left by an install that did not use alternatives.
  if [ -L "$BIN_LINK" ] && [ "$(readlink "$BIN_LINK")" != '/etc/alternatives/lyceum' ]; then
    rm -f "$BIN_LINK"
  fi
  update-alternatives --install "$BIN_LINK" lyceum "$APP_DIR/lyceum" 100 >/dev/null 2>&1 \
    || ln -sf "$APP_DIR/lyceum" "$BIN_LINK"
else
  ln -sf "$APP_DIR/lyceum" "$BIN_LINK"
fi

chmod 4755 "$APP_DIR/chrome-sandbox" 2>/dev/null || true

if command -v update-mime-database >/dev/null 2>&1; then
  update-mime-database /usr/share/mime >/dev/null 2>&1 || true
fi

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || true
fi

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -ftq /usr/share/icons/hicolor >/dev/null 2>&1 || true
fi

exit 0
