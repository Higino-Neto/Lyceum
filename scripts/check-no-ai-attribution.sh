#!/bin/sh
# Fails when any commit in the given range carries an AI co-author/attribution
# (Claude, Anthropic) or an Anthropic author/committer e-mail. Keeps the GitHub
# contributor list limited to the maintainer.
#   scripts/check-no-ai-attribution.sh <base>..<head>
range="${1:-HEAD}"
bad="$(git log --format='%H%x09%an <%ae>%x09%cn <%ce>%n%B%x1e' "$range" \
  | awk 'BEGIN { RS = "\x1e" } tolower($0) ~ /co-authored-by:[^\n]*(claude|anthropic)|noreply@anthropic\.com|@anthropic\.com/ { sub(/^\n+/, ""); split($0, l, "\t"); print l[1] }')"
if [ -n "$bad" ]; then
  echo "AI attribution found in commit(s):"
  echo "$bad" | sed 's/^/  /'
  echo "Remove the Co-Authored-By / attribution lines (git commit --amend or rebase) and push again."
  exit 1
fi
echo "No AI attribution in $range."
