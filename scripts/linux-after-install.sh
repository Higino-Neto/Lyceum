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
# /usr/bin/lyceum points at the launcher: CLI subcommands (lyceum convert,
# lyceum meta, ...) run on the bundled Electron in Node mode, anything else
# starts the app. Older packages without the launcher link the app binary.
CLI_DIR="$APP_DIR/resources/cli"
BIN_TARGET="$APP_DIR/lyceum"
if [ -f "$CLI_DIR/lyceum" ]; then
  chmod 755 "$CLI_DIR/lyceum" 2>/dev/null || true
  BIN_TARGET="$CLI_DIR/lyceum"
fi

if command -v update-alternatives >/dev/null 2>&1; then
  # Drop a plain symlink left by an install that did not use alternatives.
  if [ -L "$BIN_LINK" ] && [ "$(readlink "$BIN_LINK")" != '/etc/alternatives/lyceum' ]; then
    rm -f "$BIN_LINK"
  fi
  # An upgrade from a package that registered the app binary: replace it.
  update-alternatives --remove lyceum "$APP_DIR/lyceum" >/dev/null 2>&1 || true
  update-alternatives --install "$BIN_LINK" lyceum "$BIN_TARGET" 100 >/dev/null 2>&1 \
    || ln -sf "$BIN_TARGET" "$BIN_LINK"
else
  ln -sf "$BIN_TARGET" "$BIN_LINK"
fi

# Man pages and shell completions of the command line (links into the app,
# so upgrades refresh them; removed by linux-after-remove.sh).
link_cli_file() {
  [ -f "$1" ] || return 0
  mkdir -p "$(dirname "$2")" 2>/dev/null || return 0
  ln -sf "$1" "$2" 2>/dev/null || true
}
for page in "$CLI_DIR"/man/*.1; do
  [ -f "$page" ] && link_cli_file "$page" "/usr/share/man/man1/$(basename "$page")"
done
link_cli_file "$CLI_DIR/completions/lyceum" /usr/share/bash-completion/completions/lyceum
link_cli_file "$CLI_DIR/completions/_lyceum" /usr/share/zsh/site-functions/_lyceum
link_cli_file "$CLI_DIR/completions/lyceum.fish" /usr/share/fish/vendor_completions.d/lyceum.fish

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
