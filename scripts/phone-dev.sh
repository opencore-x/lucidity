#!/usr/bin/env bash
# Put the owner's iPhone dev build ("Lucidity Dev") on this checkout's code.
#
# It starts Metro on 8090 and the local API on 3001 if they aren't running, then launches the app
# pointed at this Mac BY NAME. Never by IP: the Mac's address changes with DHCP, and an app pinned
# to yesterday's address shows "can't find Metro" (192.168.1.6 became 192.168.1.10 on 2026-10-11).
#
#   pnpm phone:dev            start what's missing and launch the app
#   pnpm phone:dev --status   only report what is running and where the phone would look
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
host="$(scutil --get LocalHostName | tr '[:upper:]' '[:lower:]').local"
metro_port=8090
api_port=3001
app=com.lucidity.app.dev

listening() { lsof -ti ":$1" >/dev/null 2>&1; }
owner() { lsof -a -p "$(lsof -ti ":$1" | head -1)" -d cwd 2>/dev/null | awk 'NR==2{print $NF}'; }

echo "Mac: $host"
for port in $metro_port $api_port; do
  if listening "$port"; then echo "  :$port in use by $(owner "$port")"; else echo "  :$port free"; fi
done
[ "${1:-}" = "--status" ] && exit 0

# Another checkout's server on these ports would put its code on the phone. Say so and stop.
for port in $metro_port $api_port; do
  if listening "$port" && [[ "$(owner "$port")" != "$root"* ]]; then
    echo "Port $port belongs to another checkout. Stop it there, or run this from that checkout." >&2
    exit 1
  fi
done

if ! listening $api_port; then
  (cd "$root" && nohup pnpm dev:api > /tmp/lucidity-dev-api.log 2>&1 < /dev/null &)
  echo "Started the local API, log in /tmp/lucidity-dev-api.log"
fi
if ! listening $metro_port; then
  (cd "$root/apps/mobile" && APP_ENV=development LUCIDITY_ICLOUD_VAULT=1 nohup npx expo start --port $metro_port > /tmp/lucidity-metro-$metro_port.log 2>&1 < /dev/null &)
  echo "Started Metro, log in /tmp/lucidity-metro-$metro_port.log"
  until curl -s -m 2 "http://localhost:$metro_port/status" | grep -q running; do sleep 2; done
fi

device="${LUCIDITY_PHONE:-$(xcrun devicectl list devices 2>/dev/null | awk '/iPhone/ && /available/ {for (i = 1; i <= NF; i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F-]{27}$/) {print $i; exit}}')}"
[ -n "$device" ] || { echo "No paired iPhone is available. Unlock it and keep it on this network." >&2; exit 1; }
# A launch does nothing useful on a locked phone: the app is suspended before it loads.
if xcrun devicectl device info lockState --device "$device" 2>/dev/null | grep -q 'passcodeRequired: true'; then
  echo "The phone is locked. Unlock it and run this again." >&2
  exit 1
fi
xcrun devicectl device process launch --device "$device" --terminate-existing "$app" -- -RCT_jsLocation "$host:$metro_port" | tail -1
echo "Launched $app against $host:$metro_port"
