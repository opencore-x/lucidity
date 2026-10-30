# GitHub contribution card

The Dashboard's GitHub card shows the connected user's actual contribution calendar.
It displays the past-year total and 13 weeks at a time, with buttons to browse older
weeks. Tap a day for its count; Open GitHub opens the user's profile. Horizontal
swipes remain available for changing Deck cards.

## Setup

Apply migrations through `0037_github_data_connections.sql` and configure the
separate GitHub OAuth app described in [GitHub data connections](github-connection.md).
Existing verified Clerk GitHub sign-ins remain readable, but new connections use
dedicated OAuth. GitHub email does not need to match Lucidity email, and the same
GitHub account can be authorized independently by multiple Lucidity users.

## Refresh behavior

- `GET /api/github/contributions` requires the current Lucidity user. The backend
  resolves their dedicated GitHub connection (or an existing verified Clerk account) and queries GitHub's
  GraphQL `viewer`. It checks the returned GitHub user ID against the connected account.
- Successful snapshots are reusable for 12 hours. The Postgres row has a 60-second
  lease so concurrent devices and API processes cannot both start a refresh. Lease
  IDs prevent late responses from overwriting a newer account or refresh.
- Pulling to refresh the Deck also checks the GitHub connection and requests
  contributions with `?refresh=1`. This bypasses a successful snapshot's 12-hour
  window once it is at least one minute old. Repeated pulls, active leases and
  failure cooldowns still reuse the saved graph.
- The phone hydrates a saved snapshot before fetching. It checks connection identity on mount/foreground; the contribution request
  normally runs only when the persisted `retryAt` has elapsed. A stale graph
  stays visible throughout the request.
- Failures retain the last good snapshot and normally wait 15 minutes before another
  attempt. GitHub `Retry-After` and exhausted-rate-limit reset times take precedence.
  GraphQL errors in HTTP 200 responses are treated as failures.
- Cache files are scoped by API environment, Clerk user, and GitHub connection revision.
  Changing users or accounts never shows the preceding identity's calendar.
- First load shows a loading state, and disconnected users see Connect GitHub.
  There is no scheduled refresh when the app is closed.
- A new dedicated authorization gets a new connection revision and fresh snapshot.
  The legacy `POST /api/github/reconnected` endpoint releases only token failure
  cooldowns for older clients; it cannot bypass a healthy snapshot's 12-hour interval.

## Verification

The focused tests cover the freshness boundary, failure retention, malformed responses,
rate limits, user identity checks, month navigation, persisted freshness, and dates in
time zones west of UTC. With `TEST_DATABASE_URL` set to a disposable Postgres database,
`apps/api/src/routes/github.integration.test.ts` also runs migrations and exercises
HTTP authentication, cache isolation, concurrent claims, and expired lease recovery.

References: [GitHub calendar schema](https://docs.github.com/en/graphql/reference/users#contributioncalendar),
[Clerk provider tokens](https://clerk.com/docs/reference/backend/user/get-user-oauth-access-token),
[connecting social accounts](https://clerk.com/docs/guides/development/custom-flows/account-updates/manage-sso-connections).
