#!/usr/bin/env bash
# Signs a running emulator or simulator into a Clerk user, with no form to drive.
#
#   scripts/dev-signin.sh <email-or-user-id> [android|ios]
#
# Mints a Clerk sign-in token with CLERK_SECRET_KEY and hands it to the app as
# `lucidity-dev:///?dev_ticket=...`, which `lib/auth/devTicketSignIn.ts` consumes. Development
# builds are the separate "Lucidity Dev" app; set LUCIDITY_APP=release to sign in the release one. The ticket
# strategy completes in one call, so it also sidesteps this instance's second-factor
# requirement, which the app has no UI for.
set -euo pipefail

WHO="${1:?usage: dev-signin.sh <email-or-user-id> [android|ios]}"
PLATFORM="${2:-android}"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"

TICKET=$(node -e "
require('dotenv').config({ path: '$ROOT/.env' });
const key = process.env.CLERK_SECRET_KEY;
if (!key) { console.error('CLERK_SECRET_KEY missing from $ROOT/.env'); process.exit(1); }
// A ticket skips the account's second factor. Until launch .env opts in to the live instance with
// DEV_SIGNIN_ALLOW_LIVE=1 (Lucidity #461); without it, only a Clerk test key is accepted.
if (!key.startsWith('sk_test_') && process.env.DEV_SIGNIN_ALLOW_LIVE !== '1') {
  console.error('Refusing: CLERK_SECRET_KEY in $ROOT/.env is live and DEV_SIGNIN_ALLOW_LIVE is not set.');
  process.exit(1);
}
const H = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
const who = process.argv[1];
(async () => {
  let userId = who;
  if (!who.startsWith('user_')) {
    const r = await fetch('https://api.clerk.com/v1/users?email_address=' + encodeURIComponent(who), { headers: H });
    const list = await r.json();
    if (!Array.isArray(list) || !list.length) { console.error('no Clerk user for ' + who); process.exit(1); }
    userId = list[0].id;
  }
  const r = await fetch('https://api.clerk.com/v1/sign_in_tokens', {
    method: 'POST', headers: H, body: JSON.stringify({ user_id: userId, expires_in_seconds: 600 }),
  });
  const body = await r.json();
  if (!body.token) { console.error('mint failed: ' + JSON.stringify(body).slice(0, 300)); process.exit(1); }
  console.log(body.token);
})();
" "$WHO" 2>/dev/null | tail -1)

# On the root path, not a path of its own: expo-router routes whatever comes in, so
# `lucidity://dev-signin` lands on "Oops! This screen doesn't exist" with a valid session
# behind it. The root is a real route and ignores a query parameter it does not know.
if [ "${LUCIDITY_APP:-dev}" = "release" ]; then SCHEME=lucidity; PACKAGE=com.lucidity.app
else SCHEME=lucidity-dev; PACKAGE=com.lucidity.app.dev; fi
URL="$SCHEME:///?dev_ticket=$TICKET"

if [ "$PLATFORM" = "ios" ]; then
  xcrun simctl openurl booted "$URL"
else
  # `am start` and not `input text`: the URL is long and full of characters adb would mangle.
  adb shell am start -a android.intent.action.VIEW -d "$URL" "$PACKAGE" >/dev/null
fi
echo "sent a sign-in ticket for $WHO to $PLATFORM"
