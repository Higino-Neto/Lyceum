#!/bin/sh
# Builds the Flathub manifest locally from the current git commit (not the
# release tag), installs it for the user and runs the Flathub linter.
#   packaging/flatpak/test-local.sh [--run]
# Commit first: flatpak-builder clones the repository, so only committed
# files are built. Supabase settings come from the repository's .env.
set -eu
repo=$(git rev-parse --show-toplevel)
work="$HOME/.cache/lyceum-flatpak/source-build"
mkdir -p "$work"
. "${LYCEUM_ENV:-$repo/.env}"
branch=$(git -C "$repo" rev-parse --abbrev-ref HEAD)
sed -e "s#url: https://github.com/Higino-Neto/Lyceum.git#url: file://$repo#" \
    -e "s#tag: v[0-9.]*#branch: $branch#" \
    -e "s#@SUPABASE_URL@#$VITE_SUPABASE_URL#" \
    -e "s#@SUPABASE_ANON_KEY@#$VITE_SUPABASE_ANON_KEY#" \
    "$repo/packaging/flatpak/io.github.Higino_Neto.Lyceum.yml" > "$work/io.github.Higino_Neto.Lyceum.yml"
cp "$repo/packaging/flatpak/generated-sources.json" "$work/"
cd "$work"
flatpak run org.flatpak.Builder --user --install --install-deps-from=flathub \
  --force-clean --state-dir="$work/state" "$work/build" io.github.Higino_Neto.Lyceum.yml
flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest io.github.Higino_Neto.Lyceum.yml || true
if [ "${1:-}" = "--run" ]; then flatpak run io.github.Higino_Neto.Lyceum; fi
