# GitHub data connections

GitHub contribution access is independent of Lucidity sign-in. A signed-in user can
connect any GitHub account they can authorize, even when its email belongs to a
different Lucidity account. This neither merges Lucidity users nor changes their
Clerk sign-in methods. Two Lucidity users may separately authorize the same GitHub
identity.

## Activate the connection

1. Create a **separate OAuth app** at [GitHub developer settings](https://github.com/settings/applications/new).
   Suggested name: **Lucidity Boards**, homepage: `https://lucidity.my`.
2. Register the exact callback **`lucidity://github-connect`**, with wildcard matching
   disabled. The browser returns directly to the installed mobile app, so a physical
   phone does not need a public callback server or a fixed Mac IP. Use separate OAuth
   registrations and secrets for development and production.
3. Apply the normal Drizzle migrations, including `0037_github_data_connections.sql`,
   to the intended API database. From the repository root:
   `npm run db:migrate --prefix packages/db`.
   Verify the target `DATABASE_URL` first; this command loads the root `.env`.
4. Set these **server-only** environment variables in that environment:

   ```dotenv
   GITHUB_CLIENT_ID=<the new OAuth app client ID>
   GITHUB_CLIENT_SECRET=<the new OAuth app client secret>
   GITHUB_TOKEN_ENCRYPTION_KEY=<base64 of 32 random bytes>
   ```

   Generate the encryption key once with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
   Save it in the server secret store; retain it across restarts and deployments.
   Changing it makes existing encrypted connections unreadable until users reconnect.
   Never put these values in `EXPO_PUBLIC_*` variables or source control.

5. Restart the API and reload the updated mobile app. Stay signed in to the desired
   Lucidity account and tap **Connect GitHub**. Choose the desired GitHub account.
   The graph uses GitHub's authenticated viewer, never a client-supplied username.

The implementation supports expiring tokens and refresh-token rotation; the OAuth
app's expiring-token setting can remain enabled. It requests `read:user`, without
repository write access. Contribution visibility follows GitHub's permissions and
profile settings. See [GitHub's OAuth flow documentation](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
and [OAuth app registration](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app).

Without the three variables, the API still starts, existing verified Clerk GitHub
connections remain readable, and new connection requests return a clear unavailable
message. The new migration must be applied before enabling these variables. The
mobile connection endpoints require this updated API; deploy the API before the
mobile update.

## How it works

- `POST /api/github/connect/start`: authenticated request creates one pending attempt
  for the current Lucidity user, a random state, and an S256 PKCE challenge. The server
  stores a hash of the state and an encrypted verifier, expiring after ten minutes.
- `POST /api/github/connect/complete`: the same authenticated Lucidity user submits
  `code` and `state`. An atomic database claim rejects expired/replayed/cross-user
  callbacks. The server exchanges the code and verifies identity with GitHub `/user`.
  Email is not read or compared.
- The connection row stores the GitHub ID/login and encrypted token pair. AES-256-GCM
  binds credentials to both their Lucidity owner and a new connection revision. No
  credentials are returned to the phone or included in provider error messages.
- `GET /api/github/connection`: returns availability and public connection identity.
  Mobile cache keys include API environment, Lucidity session user, and connection
  revision, so reconnecting cannot reuse another account's calendar.
- `GET /api/github/contributions`: uses the dedicated connection first, retaining the
  existing 12-hour snapshot cache. Token refresh runs inside the database cache lease;
  refreshed tokens are checked against the original GitHub ID before being stored.
- `DELETE /api/github/connection`: discards that user's credentials and snapshot and
  cancels pending attempts. A tombstone prevents fallback to a Clerk sign-in token.
  It does not revoke the OAuth app globally at GitHub, which could affect other
  separately authorized Lucidity accounts. No disconnect settings screen is added
  by this change; this endpoint establishes the connection lifecycle.
- Warm browser returns and cold-start Expo Router callbacks use the same completion
  helper, avoiding duplicate token exchanges within the app process. A newer attempt
  or a disconnect cannot be overwritten by an older in-flight callback.

## Verification

The API integration suite applies the real SQL migrations to a disposable Postgres
and checks authenticated routes, different Lucidity emails with one GitHub identity,
state expiry/replay/cross-user rejection, overlapping attempts, encrypted storage,
refresh rotation, and disconnect behavior. OAuth encryption tests check tampering
and owner/revision binding. Mobile tests check callback parsing, cancellation errors,
duplicate returns, scope isolation, and the existing social sign-in flow.

The actual GitHub consent screen and physical-phone return must be checked after
registration/configuration. Automated integration tests stub GitHub's token, user,
and GraphQL responses; they do not prove the live provider setup.
