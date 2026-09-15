# GitHub contribution card

The Dashboard's GitHub card shows the connected user's actual contribution calendar.
It displays the past-year total and 13 weeks at a time, with buttons to browse older
weeks. Tap a day for its count; Open GitHub opens the user's profile. Horizontal
swipes remain available for changing Deck cards.

## Setup

1. Apply `packages/db/drizzle/0036_github_contribution_cache.sql` through the normal
   Drizzle migration workflow before deploying the updated API.
2. Enable GitHub as a social connection in the same Clerk instance used by the
   API and mobile app. Existing GitHub sign-ins use their connected account. Other
   users can tap **Connect GitHub** on the card without signing out of Lucidity.
3. Use Clerk's production GitHub OAuth credentials for production. No GitHub PAT
   is bundled into the app or stored in the database. Clerk holds the provider token;
   only the API retrieves it. Private contribution totals follow GitHub permissions
   and the user's contribution visibility settings (`read:user` is needed for
   private/internal contribution inclusion).

Register `lucidity://github-connect` as an allowed native return URL in that Clerk
instance, alongside the existing sign-in return URLs. It is intercepted by Expo's
authentication browser; the route also handles a cold-start return.

## Refresh behavior

- `GET /api/github/contributions` requires the current Lucidity user. The backend
  resolves their verified GitHub external account through Clerk and queries GitHub's
  GraphQL `viewer`. It checks the returned GitHub user ID against the connected account.
- Successful snapshots are reusable for 12 hours. The Postgres row has a 60-second
  lease so concurrent devices and API processes cannot both start a refresh. Lease
  IDs prevent late responses from overwriting a newer account or refresh.
- The phone hydrates a saved snapshot before fetching. On mount or foreground, it
  contacts the API only when the persisted `retryAt` has elapsed. A stale graph
  stays visible throughout the request.
- Failures retain the last good snapshot and normally wait 15 minutes before another
  attempt. GitHub `Retry-After` and exhausted-rate-limit reset times take precedence.
  GraphQL errors in HTTP 200 responses are treated as failures.
- Cache files are scoped by API environment, Clerk user, and GitHub external account.
  Changing users or accounts never shows the preceding identity's calendar.
- First load shows a loading state, and disconnected users see Connect GitHub.
  There is no scheduled refresh when the app is closed.
- After OAuth reauthorization, `POST /api/github/reconnected` releases only token
  failure cooldowns. It cannot bypass a healthy snapshot's 12-hour interval.

## Verification

The focused tests cover the freshness boundary, failure retention, malformed responses,
rate limits, user identity checks, month navigation, persisted freshness, and dates in
time zones west of UTC. With `TEST_DATABASE_URL` set to a disposable Postgres database,
`apps/api/src/routes/github.integration.test.ts` also runs migrations and exercises
HTTP authentication, cache isolation, concurrent claims, and expired lease recovery.

References: [GitHub calendar schema](https://docs.github.com/en/graphql/reference/users#contributioncalendar),
[Clerk provider tokens](https://clerk.com/docs/reference/backend/user/get-user-oauth-access-token),
[connecting social accounts](https://clerk.com/docs/guides/development/custom-flows/account-updates/manage-sso-connections).
