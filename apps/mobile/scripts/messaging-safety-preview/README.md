# Safety report preview

Run `EXPO_PUBLIC_API_URL=http://127.0.0.1:3001 node scripts/messaging-safety-preview/start.cjs`
from `apps/mobile`, then launch a compatible iOS debug binary with
`-RCT_jsLocation localhost:8123`. This uses the production safety form and API
client with synthetic API responses and identity. No real account is used.

Exercise a message, a profile (with blocking), a shared task (no guessed author),
and unavailable content (error/retry, no Send action). Each reset simulates one
failed report submission; retry must preserve the report ID. Check the success
state, block/unblock confirmation and Blocked people. Toggle theme on the preview
menu and repeat at a larger system text size. This fixture does not establish real
API permissions or live delivery; the database integration suite covers those.
