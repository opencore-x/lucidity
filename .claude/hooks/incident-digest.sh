#!/bin/sh
# Lucid connection-incident digest — runs at Claude Code SessionStart.
# Surfaces any NEW incident bundles the phone/daemon flight recorder has written
# since the last session, so a fresh connection failure greets you unprompted.
# Silent no-op until the recorder ships (Lucidity: connection flight recorder task).
# Bundle contract lives in CLAUDE.md ▸ "Connection Diagnostics & Incidents".
set -u

DIR="$HOME/.lucidity/incidents"
[ -d "$DIR" ] || exit 0
marker="$DIR/.last-digest"

# "New since last session" = bundles modified after the marker. First run (no
# marker) considers the last 24h so we don't dump ancient history on day one.
if [ -f "$marker" ]; then
  list=$(find "$DIR" -maxdepth 1 -name '*.json' -newer "$marker" 2>/dev/null | sort)
else
  list=$(find "$DIR" -maxdepth 1 -name '*.json' -mtime -1 2>/dev/null | sort)
fi

# Refresh the marker every session so the same incident greets you exactly once.
touch "$marker" 2>/dev/null || true

[ -n "$list" ] || exit 0

count=$(printf '%s\n' "$list" | grep -c .)
echo "⚠ $count new Lucid connection incident(s) since last session:"
printf '%s\n' "$list" | while IFS= read -r f; do
  [ -n "$f" ] || continue
  base=$(basename "$f")
  summary=""
  if command -v jq >/dev/null 2>&1; then
    summary=$(jq -r '.summary // empty' "$f" 2>/dev/null)
  fi
  if [ -n "$summary" ]; then
    echo "  • $base — $summary"
  else
    echo "  • $base"
  fi
done
newest=$(printf '%s\n' "$list" | tail -n 1)
echo "Newest: cat \"$newest\" — then diagnose per CLAUDE.md ▸ Connection Diagnostics & Incidents."
