# API, data and auth gotchas

Use the [API deployment runbook](../api-deployment.md) for production changes and the [mobile sync design](../mobile-sync-design.md) for offline task behavior.

## API and data

### Smart Capture can stop after a hosting move even when every saved environment variable matches.

Render supplies `RENDER=true` outside the service's saved variables. `smartCaptureConfig` uses that to allow a remote database, so the first DigitalOcean startup logged `remote_database_requires_opt_in` with the correct production key and enabled flag. Set `JEV_CAPTURE_ALLOW_REMOTE_DATABASE=true` in the production deployment and verify the effective worker configuration. Keep the local-development guard intact.

### `packages/db` has TWO barrels, and consumers import the one you didn't edit.

A new
schema file added to `src/schema/index.ts` typechecks fine inside the package and then fails
in `apps/api` with `Module '"@lucidity/db"' has no exported member 'organizationMembers'` —
because `src/index.ts` keeps its own hand-written list of `export *` lines and that is what
the package's `exports` map points at. Add every new schema file to both. Related: these
packages compile to `dist/`, so a stale build produces the identical error message for a
completely different reason — run `pnpm --filter @lucidity/db build` before believing it.

### An already-existing migration object can indicate drift in the migration journal.

Compare the live schema with the committed migration and the applied journal before
retrying. Drizzle records the hash of the SQL contents and the `when` value from
`drizzle/meta/_journal.json`. Verify each object's shape as well as its existence and
use the [API deployment runbook](../api-deployment.md) to plan an approved production repair.

### Widening a shared Zod schema breaks the optimistic-update objects in three apps at once.

Adding one required field to `TaskSchema`/`ProjectSchema` compiles everywhere except
`hooks/useTasks.ts`, `hooks/useProjects.ts` and `utils/helpers.ts` in *each* of `apps/mobile`
and `apps/web`, which hand-build a full literal for the optimistic row (`userId: 'temp-user'`,
and web's `INBOX_PROJECT`). The error names the missing property but points at the client,
not at the schema you changed. Grep `temp-user` and `INBOX_PROJECT` after any schema
widening.

### A driver branch in `createDb` silently collapses drizzle's row inference everywhere.

Returning either a neon-http or a node-postgres drizzle instance makes TypeScript infer the
union, `db.select()` starts yielding `any`, and ~40 `implicitly has an 'any' type` errors
appear in `connections.ts`, `conversations.ts` and friends — files you never touched, which
reads as an unrelated regression. Pin the return type to `NeonHttpDatabase<typeof schema>`
and cast the other branch. Also note `packages/db` is `"type": "module"`, so a bare `require`
for the conditional load typechecks (via `@types/node`) and is `undefined` at runtime — use
`createRequire(import.meta.url)`.

### A Drizzle `sql<Date>` aggregate is a lie, and it shifts timezones.

``sql<Date |
null>`min(${table.someTimestamp})` `` compiles clean, reads clean, and returns the string
`"2026-07-20 07:00:00"` at runtime — an aggregate bypasses the column's type mapping, so
the annotation is decoration, not a cast. The damage lands downstream: `new
Date("2026-07-20 07:00:00")` (space-separated, no `Z`) parses as **local** time, so every
timestamp silently shifts by the reader's offset. That only misbehaves for readers outside
UTC, and it reads as a data bug rather than a serialisation one. Format in SQL instead:
`to_char(min(...), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`. Plain column selects are unaffected —
this is only aggregates and raw fragments.

### A rejected write can still leave a row behind.

Anything that find-or-creates a parent
*before* validating the child leaks empty parents: a journal POST rejected with 409 had
already created the day, so a client replaying ids it didn't own could litter someone's
timeline with days they never wrote. Settle the child's identity first, then touch the
parent. Invisible until you assert on a second user's list being empty.

## Authentication

### "Your sign-in changed. Please try again." on a slow request meant a Clerk token refresh, not a sign-out.

`AccountSession` registered a new token getter every time Clerk handed out a new
`getToken` function, which it does on re-renders within the same session, and the request guard
in `lib/auth/requestSession.ts` treats a new getter as a new session and throws away every
response in flight. Quick requests rarely straddled one; Act instructions, which take seconds,
lost nearly every answer. The mount is the session now (an account switch remounts it by key) and
the latest getter is read through a ref. If the message comes back, check that
`AccountSessionProvider` still registers once per mount before suspecting auth.

### "Could not sign in with Google" on a dev build can be an old Clerk key left in the local env.

The app boots with `clerk isLoaded = true` and every Google sign-in fails with the generic error.
On 5 December 2026 the production Clerk instance had moved to `lucidity.build`, while `.env` and
`.env.local` still carried the `pk_live_` key for `clerk.lucidity.my`, which now answers every
request with Cloudflare error 1000, "DNS points to prohibited IP". Decode the key
(`echo ${KEY#pk_live_} | base64 -d`) and curl `https://<that host>/v1/environment` before reading
any app code. Sign-in worked again with the `.build` key and
`EXPO_PUBLIC_API_URL=https://api.lucidity.build` in `.env.local`, after restarting Metro with
`--clear`. The same night the Mac's default DNS returned nothing for `*.neon.tech` while 1.1.1.1
answered, so a local API could not reach the database either.

### "Could not sign in with Google" on iOS, while Clerk's dashboard shows the sign-in succeeded.

The Google sheet completes and closes, then the app shows the generic error. Underneath it is a
Clerk `401 signed_out` ("You are signed out") on `GET /v1/client/sign_ins/<id>?rotating_token_nonce=...`,
the call where the app claims the session Google just created. Each attempt still leaves an active
session on the user in Clerk, on a client the app then throws away, so the dashboard makes it look
as though sign-in works. Cause: the iOS redirect was the bare `lucidity://`, which Clerk returns as
`lucidity:?created_session_id=...&rotating_token_nonce=...`. Since at least 2026-09-26 the browser
adds an empty `#` to that redirect, and in a URL with no `//` or path it lands inside the query as
`%23`, so the 40-character nonce reached Clerk as 41. Every native Google sign-in failed, TestFlight
included; the 0.3.0 TestFlight looked fine only because it was already signed in. `lib/auth/redirect.ts`
had kept the bare scheme on purpose because it "has been signing people in for months". Fix:
`<scheme>://sso-callback` on both platforms, which is Clerk's default, so the `#` stays a fragment.
Diagnosing it took a `console.warn` on the caught error (the app hides it behind the generic
message), a wrapper on `globalThis.fetch` for Clerk's requests, and Clerk's Backend API
`GET /v1/sessions?user_id=...` to see the orphaned sessions.

### Clerk's signing-key cache is shared across clients.

`@clerk/backend` 2.33.0
caches JWKS by `kid`, not by secret key. During a two-instance cutover, changing
which client verifies a token does not exclude an already cached old signing key.
`clerkMigrationMiddleware` checks the verified `sessionClaims.iss` against the
selected publishable key after authentication. Its RSA-signed regression test
warms both caches, expires the legacy window, and verifies rejection of old
Bearer tokens and cookies. Keep that check when removing cutover support.
