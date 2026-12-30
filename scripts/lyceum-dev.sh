#!/usr/bin/env bash
# Lyceum Dev: o código deste repositório, com biblioteca própria, ao lado do Lyceum instalado.
#   lyceum-dev [arquivo]   abre; monta de novo só se o código mudou
#   lyceum-dev copiar      traz uma cópia nova da biblioteca do Lyceum instalado
#   lyceum-dev instalar    põe o comando e a entrada "Lyceum Dev" no menu
set -euo pipefail
HERE=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
DATA=${XDG_DATA_HOME:-$HOME/.local/share}
LOG=${XDG_CACHE_HOME:-$HOME/.cache}/lyceum-dev.log
# O menu de aplicativos nem sempre conhece o Node do nvm.
if ! command -v node >/dev/null; then
  for dir in "$HOME"/.nvm/versions/node/*/bin "$HOME/.volta/bin" "$HOME/.local/share/fnm/aliases/default/bin"; do
    [ -x "$dir/node" ] && PATH=$dir:$PATH
  done
fi
case "${1:-}" in
  copiar) exec node "$HERE/scripts/copy-library-to-dev.mjs" ;;
  instalar)
    mkdir -p "$HOME/.local/bin" "$DATA/applications"
    ln -sfn "$HERE/scripts/lyceum-dev.sh" "$HOME/.local/bin/lyceum-dev"
    cat > "$DATA/applications/lyceum-dev.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Lyceum Dev
Comment=O código mais novo do Lyceum, com uma biblioteca separada
Exec=$HOME/.local/bin/lyceum-dev %f
Icon=$HERE/resources/icons/icon-dev_512.png
StartupWMClass=lyceum-dev
Terminal=false
Categories=Development;
DESKTOP
    echo "Pronto: \"Lyceum Dev\" está no menu e o comando é lyceum-dev." ;;
  *)
    files=()
    for file in "$@"; do files+=("$(realpath -- "$file")"); done
    mkdir -p "$(dirname "$LOG")"
    if ! node "$HERE/scripts/run-snapshot.mjs" --if-changed "${files[@]}" 2>&1 | tee "$LOG"; then
      notify-send -a "Lyceum Dev" -u critical "Lyceum Dev não abriu" "Veja o motivo em $LOG" || true
      exit 1
    fi ;;
esac
