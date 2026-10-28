# Account deletion preview

Runs the real account deletion screen with a synthetic account. Clerk, API requests,
local cleanup and sign-out are replaced with fixtures, so this cannot delete an account.

From `apps/mobile`, run:

```sh
APP_ENV=development EXPO_PUBLIC_API_URL=http://127.0.0.1:3001 node scripts/account-deletion-preview/start.cjs
```

Launch a compatible Lucidity simulator development build against `localhost:8096`:

```sh
xcrun simctl launch --terminate-running-process booted com.lucidity.app.dev -RCT_jsLocation localhost:8096
```

Open Delete account. The destructive button stays disabled for an empty or incorrect
email. Enter `alex@example.test`, then press it to start verification. Incorrect codes
show an error; `123456` completes verification. Pressing the destructive button again
simulates a server failure. Retry once more to reach the synthetic signed-out screen.
Keep my account returns to the preview's Account screen.

The fixture does not exercise live Clerk credentials or on-device storage removal.

The same preview also opens the production AI features screen and consent prompt.
Its API starts with no answer and fails the first consent save; retry must retain
the disclosure and persist the choice. Check Allow, Turn off, route reopen and the
prompt's decline action. These requests stay in the fixture and do not contact an
AI provider. They do not prove server-side cancellation or live account isolation.
