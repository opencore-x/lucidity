#!/bin/sh
# Lucid voice-diagnostics digest — runs at Claude Code SessionStart.
# Surfaces any NEW voice-diag bundles the phone shipped since the last session (a "Speak &
# Diagnose" tap), so a fresh Kokoro drop/pause capture greets you unprompted.
# Silent no-op until the harness ships one. Bundle contract lives in CLAUDE.md ▸ "Voice Diagnostics".
set -u

DIR="$HOME/.lucidity/voice-diag"
[ -d "$DIR" ] || exit 0
marker="$DIR/.last-digest"

# "New since last session" = bundles modified after the marker. First run (no marker) considers
# the last 24h so we don't dump ancient history on day one.
if [ -f "$marker" ]; then
  list=$(find "$DIR" -maxdepth 1 -name '*.json' -newer "$marker" 2>/dev/null | sort)
else
  list=$(find "$DIR" -maxdepth 1 -name '*.json' -mtime -1 2>/dev/null | sort)
fi

# Refresh the marker every session so the same capture greets you exactly once.
touch "$marker" 2>/dev/null || true

[ -n "$list" ] || exit 0

count=$(printf '%s\n' "$list" | grep -c .)
echo "🔎 $count new Lucid voice-diagnostic capture(s) since last session:"
printf '%s\n' "$list" | while IFS= read -r f; do
  [ -n "$f" ] || continue
  base=$(basename "$f")
  desc=""
  if command -v jq >/dev/null 2>&1; then
    # e.g. "5 sentences, audio" — enough to know what's in it at a glance.
    desc=$(jq -r '"\(.chunks | length) sentence(s)\(if .audio then ", audio" else "" end)"' "$f" 2>/dev/null)
  fi
  if [ -n "$desc" ]; then
    echo "  • $base — $desc"
  else
    echo "  • $base"
  fi
done
newest=$(printf '%s\n' "$list" | tail -n 1)
echo "Newest: cat \"$newest\" — then analyze per CLAUDE.md ▸ Voice Diagnostics."
