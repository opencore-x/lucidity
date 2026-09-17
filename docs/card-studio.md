# Card Studio

Card Studio is a free, curated gallery for the mobile Dashboard. It has no paid publishing or purchasing flow.

For the current development setup and next UX requests, read the
[16 September AI handoff](card-studio-handoff.md).

## Behavior

- Existing users keep Attention, Today, and GitHub. Daily rhythm, Focus, and Week in view are opt-in.
- One gallery, without Discover / Your Deck tabs, shows all six Glance/Act variants in one snapping, swipeable gallery with the next preview peeking in. Card-type shortcuts and Previous/Next buttons provide direct navigation. Previews still use interactive example data.
- A fixed selection footer names the visible card and style. Green check badges mark added cards; a plus and “Add to deck” identify available cards. A separate minus/Remove action remains available for installed cards. When browsing another style, the saved style stays named and “Use … style” switches it without adding a duplicate. Swiping does not save preferences. Essentials below the previews use the same membership and add/remove controls. Undo stays in the floating footer so it is reachable while scrolled.
- Every card has a bottom-right information button. Pagination sits in a separate capsule below the card: native Liquid Glass on supported iPhones, and a tonal surface on Android and older iOS. Tap the dots or use the screen reader's adjustable control to change pages.
- The information sheet is the entry point to Card Studio, with “Explore Card Studio” near the top. An empty deck keeps its “Add cards” action. The standalone Dashboard gallery button is removed.
- Info sheets use a direct child ScrollView for native detent sizing. The gallery keeps a non-flattened native container around the page and floating footer to avoid sheet frame correction shrinking the page. The page remains the first native child, with automatic content insets, so iOS owns large-title collapse.
- Card details show the author, data source, and last successful refresh. Attention does not claim a model/provider: existing attention responses do not record one.
- Remove, re-add, styles, and dismissed Attention updates sync to the signed-in account. Dashboard ordering controls are deferred to Lucidity #447; the preference API already supports ordering. A dismissal only hides that particular generated update. Removing Attention hides the card type.
- Removal never deletes habit check-ins, focus history, or the GitHub connection. Details and the gallery provide Undo.
- The three new cards support Glance and Act. A flip button immediately left of the information button switches the Dashboard card immediately between those views and remembers the viewed face locally. The same mounted card turns through an edge-on transition without waiting for the network. The default style remains the explicit gallery selection. Reduced Motion switches faces without rotation. Focus duration and other local card state survive the turn. Gallery previews keep their explicit side-by-side variants and do not expose a saved-style flip.
- Cached Card Studio data and pending preferences/check-ins live in SQLite, scoped by API URL and Clerk identity. Cached content remains visible while refreshing. Changes appear immediately, survive restart after local persistence, and sync in the background. Gallery/info screens provide pending/error recovery controls. Focus sessions and habit creation/editing remain server-confirmed. See [the sync design](mobile-sync-design.md).

## Layout previews

These are browser captures of the shared React Native card components with example data. Native navigation, SwiftUI hosting, and animation behavior still require device verification.

![Light card styles](images/card-studio-light.png)
![Dark card styles](images/card-studio-dark.png)

## Data

Migrations: `packages/db/drizzle/0038_card_studio.sql` and `0039_card_sync_receipts.sql`. The latter adds atomic operation receipts for safe background retries.

It adds account preferences, habits, daily check-ins, and focus sessions. A unique partial index allows one running/paused focus session per user. Preference operations merge against the latest revision; focus transitions also use revision checks. These work with Neon's HTTP driver without interactive transactions.

Habits retain history when archived. The mobile history window shows the last 90 days; older records remain in the database.

Focus sessions last 25 or 50 minutes. The server records elapsed seconds and resume timestamps, so backgrounding or restarting the app does not reset the timer. The API completes elapsed sessions at their actual deadline on the next request. A task can provide context; this does not write to the existing task time tracker. History shows the 30 most recent sessions. Sessions do not schedule a background completion notification. The new shared SQLite storage requires a native development/store build with runtime 3.

Weekly reviews default to the previous complete Monday–Sunday week in the device's IANA timezone. Counts cover all accessible completed tasks assigned to the user, or created by the user without an assignee. Details paginate separately from totals. The existing task model stores a current `completedAt`, not an immutable completion log, so reopened/repeated tasks may change prior weeks.

## Local validation

Use a disposable PostgreSQL database: the integration harness resets its contents. Never set `TEST_DATABASE_URL` to a hosted development or production database.

```sh
corepack pnpm --filter @lucidity/shared --filter @lucidity/db build
corepack pnpm --filter @lucidity/shared exec node --import tsx --test src/cardStudio.test.ts
TEST_DATABASE_URL=postgresql://localhost/card_studio_test corepack pnpm --filter @lucidity/api exec tsx --test --test-force-exit src/routes/cardStudio.integration.test.ts
corepack pnpm --filter @lucidity/mobile check-types
corepack pnpm --filter @lucidity/api check-types
```

API test files run serially because the integration suites reset the same disposable database. The integration suite applies the actual migration and checks ownership, concurrent preferences, idempotent check-ins, focus exclusivity/pause/resume/expiry, timezone boundaries, and review pagination.

## Release order

1. Apply the migration to the target database using the repository's migration process.
2. Deploy the API with `/api/card-studio` routes.
3. Build and distribute a new native binary with SQLite and runtime **3**. Runtime-2 binaries cannot run this bundle. Then use the normal runtime-matched update process.

On 16 September 2026, migration `0038_card_studio.sql` was applied to the configured shared Neon database while starting local development. The local API and Metro serve this branch, and an iPhone development build was installed and launched. The hosted API deployment and store distribution remain pending. Runtime testing on iOS and Android should cover swiping after removal/restoration, the native info sheet, font scaling, background/resume, and a second device syncing the same account. Browser previews verify the shared card layouts; they do not verify native gesture behavior or the SwiftUI/RN hosting boundary.

On 17 September, migration `0039_card_sync_receipts.sql` was applied and verified
through the repository migrator. The updated simulator app passed actual API-paused
flip and offline Remove/Undo/restart checks. See `mobile-sync-design.md` for the
current implementation, tests, remaining device acceptance, and parent #25 / child #449.
