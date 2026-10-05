# Mobile interactions and synchronization

Status, 5 October 2026: **PowerSync selected; task integration in progress**.
The user authorized implementation after comparing both pilots. Track the work
in Lucidity **M13: Local-first sync**, under existing parent **#25**. Card Studio
child #449 is complete and retains its own sender. Notes/iCloud retains its separate
storage contract. The live task service is authoritative for subsequent status.

The first task implementation covers local command persistence, authenticated
upload retries and replication credentials. **Task screens still use their existing
API hooks.** Authorized downloads, the account provider, recovery UI and native
airplane-mode acceptance are required before enabling or releasing the new path.
Production Neon and the released app have not changed.

## Current implementation checkpoint

Work is on `ankitsejwal/offline-first-mobile-app` in
[draft PR #437](https://github.com/opencore-x/lucidity/pull/437). Implementation
commits through `a960e71e` are separate from the earlier synthetic pilots.

| Task | Status at this checkpoint | Remaining boundary |
| --- | --- | --- |
| #478 Retry-safe task uploads | Implementation complete | Apply migration and deploy with the staged rollout |
| #479 Account-scoped local replication | In progress | Download authorization, mounted provider, offline account bootstrap and retention |
| #480 Task reads from the device | Pending | Lists, details, Today, Week, search and supporting project/milestone records |
| #481 Offline edits, completion and Undo | Pending; command foundation added | Connect screens, local cascades, recurrence projection and project dependencies |
| #482 Pending sync and recovery | Pending; durable rejection archive added | User-visible status and recover/retry/discard flows |
| #483 Native offline acceptance | Pending | Complete Lucidity flow on iOS and Android, account changes, storage and performance |
| #484 Hosted sync and staged release | Pending | Coordinate existing hosting #471; no new service provisioned |

### Implemented and verified

- `packages/shared/src/taskSync.ts` defines versioned task commands with stable
  operation IDs. The opt-in protocol uses existing task, occurrence and Trash API
  handlers. Ordinary REST clients keep their response shapes.
- API transaction context covers existing domain helpers, activity and receipts.
  `0060_task_sync_receipts.sql` records account-scoped operation IDs and request
  hashes atomically with task effects. Lost acknowledgments cannot duplicate an
  operation. A replay returns only its acknowledgment, never a stale or newly
  unauthorized task snapshot. Trash and Undo capture the deletion batch.
- `POST /api/sync/credentials` signs five-minute tokens for the authenticated
  Lucidity user UUID. `/api/sync/keys` supplies public JWKS. Both require server
  configuration; no private signing material goes to the mobile app. The service
  audience is `lucidity-sync`.
- `apps/mobile/lib/local-sync/task-*` adds the real PowerSync schema, database
  factory, domain command writer, account session and upload connector. SQLite
  commits task changes and command metadata together; PowerSync's CRUD queue is
  the sole durable retry owner. Database filenames include API/account scope.
- A sender captures its account's authentication once and aborts when closed.
  Temporary/auth/version errors keep pending work. Permanent rejection is archived
  locally before advancing the queue; failed recovery persistence retains the
  original operation. Recovery presentation is not implemented yet.
- Pinned RN SDK 2.3.1 / OP-SQLite 18.2.5 match the native pilot. Native runtime
  boundaries are Android `6-android-powersync`, iOS `6-watch-powersync`, or
  `8-icloud-journal-watch-powersync` with iCloud enabled. Full-app native builds
  are still required; these changes cannot ship to older binaries by OTA.

Validation: **375 API tests**, **427 mobile tests**, API/mobile type checks and
changed-file mobile lint pass. One additional cross-package test drives the real
PowerSync SQLite upload queue through the real task API and PostgreSQL, drops a
response after commit, then retries, edits, trashes and restores without duplication.
This test verifies uploads; it does not exercise the PowerSync download stream.
CI runs it after the API suite to avoid concurrent fixture resets. Five CI scope
tests and the runner dry-run also pass.

Reproduce against a dedicated disposable PostgreSQL database, never production:

```sh
TEST_DATABASE_URL=postgresql://sync_pilot@127.0.0.1:55085/lucidity_sync_test \
  pnpm --filter @lucidity/api test
pnpm --filter @lucidity/mobile test
TEST_DATABASE_URL=postgresql://sync_pilot@127.0.0.1:55085/lucidity_sync_test \
  pnpm --filter @lucidity/mobile exec tsx --test --test-force-exit \
  ../../spikes/mobile-sync/powersync/task-api.test.mts
pnpm --filter @lucidity/api --filter @lucidity/mobile check-types
```

Use repository pnpm 10.28.1. Local logs live under ignored
`.context/sync-pilot/`. Migration 0060 was applied only to the isolated test
database. The local PostgreSQL cluster uses port 55085 and logical WAL for the
retained pilot slots; its data can be reused for further development.

### Next implementation gate

Continue **#479** with download rules and one account provider before **#480**
switches task reads. Match the API's `taskPrivacyCondition` and project/org access
rules: private requests protect recursive descendants, suspended memberships
lose access, public link visibility does not grant enumeration, and Trash has
additional write/retention rules. Test sharing changes and revocation through
the real replication service. Do not substitute a broad project-membership stream.

The provider must own one database handle, connection and lifecycle per account,
support launch using the previously authenticated account while offline, close
before reopening that scope, and define sign-out/account-deletion retention.
Then move task reads and mutations to SQLite together, preserving independent
TanStack Query ownership for unmigrated domains. Local descendant cascades,
occurrence projections and supporting project writes need explicit integration;
the current command writer does not claim those flows are complete.

Acceptance remains: after initial sign-in/download, airplane-mode task reads and
edits survive force quit/reopen; reconnecting uploads saved edits without losing
newer intent, and other-client changes arrive. Background delivery while a mobile
OS has terminated the app is not guaranteed. Hosted provisioning and production
deployment belong to #484 after native acceptance.

## Task sync pilots, 5 October 2026

The completed comparison evaluated PowerSync and WatermelonDB on the same small
task workflow. The following criteria and evidence explain the selection above;
the original pilot scope did not replace the separate Notes/iCloud storage contract.

Both pilots should use one task-list/editor workflow, the same synthetic accounts and fixture sizes, and separate local databases. Keep them under `spikes/mobile-sync/`, outside the release app. Run candidate development in parallel in isolated Git worktrees, with one agent per engine and a coordinator reviewing the same acceptance cases. Coordinate native builds and simulator use separately. Reuse Lucidity's domain validation for task writes where possible and record every required API change. The engines can have different transport endpoints, but must obey the same permissions and task behavior.

First prove that each candidate builds and runs with the app's Expo 57 / React Native 0.86.3 versions on iOS and Android. Pin the tested library versions and record any native patches or configuration plugins. Stop and report a compatibility failure before investing in a larger integration. Browser or Node tests cannot establish mobile durability or native compatibility.

Then exercise task creation, editing, completion, deletion and Undo, including a newly created project's parent/subtask dependencies. Include one recurring task so an offline completion must target the captured occurrence rather than whichever occurrence is current when the request arrives. Use 1,000 tasks for functional acceptance and 10,000 for a separate performance pass.

| Scenario | Required evidence from both pilots |
| --- | --- |
| Offline launch and restart | After initial sync, existing tasks and offline edits survive force quit/reopen. The saved account can reach its data without a fresh network request. A project need not have been opened before going offline. |
| Reconnection and interrupted uploads | Create/edit/complete/delete synchronize; dropping a response after server commit does not duplicate a task, advance recurrence twice, or repeat a side effect. Newer local edits survive delayed responses. |
| Concurrent devices | Independent-field edits survive. Same-field conflicts and delete-versus-edit have explicit, repeatable outcomes. Record what the library supplies and what we implement. |
| Other writers | Changes through the existing API, including web/MCP writes and cascade effects, reach the phone. Test permissions changing while a device is offline. |
| Accounts and failures | Expired authentication pauses sending and preserves work. Switching accounts never exposes or uploads another account's records. Permanent rejection preserves recoverable intent without blocking unrelated tasks. |
| Storage and upgrades | Failed local persistence never reports a successful save. A schema upgrade preserves pending edits; an older client returning after an upgrade is handled explicitly. |

For PowerSync, run its real service against the test Postgres database and exercise its native SQLite adapter and upload queue. A mocked stream is not a completed pilot. Keep writes behind our API and measure the work needed for validation, operation receipts, rejection recovery, and recurrence. Its [React Native SDK](https://docs.powersync.com/client-sdks/reference/react-native-and-expo) and [write integration](https://docs.powersync.com/handling-writes/writing-client-changes) describe these seams.

For WatermelonDB, implement the actual [pull/push protocol](https://watermelondb.dev/docs/Sync/Backend), including a consistent change cursor, deletion records, permission changes, transaction boundaries, and writes from existing clients. Measure that backend work as part of the comparison. Its [default per-column client-wins conflict policy](https://watermelondb.dev/docs/Implementation/SyncImpl) must be assessed against task semantics rather than assumed to be our desired behavior.

Correctness and native compatibility are pass/fail requirements. Among candidates that pass, compare implementation and maintenance burden, additional services, migration effort, local launch/query latency, reconnect time, bytes transferred, and app/storage size. Report timings on the same device and fixtures. Include estimated hosting cost and verified assumptions: [Postgres replication can prevent Neon scale-to-zero](https://neon.com/blog/building-patterns-unlocked-by-scale-to-zero), which matters for this app's low-idle-cost preference. Local testing alone cannot verify a Neon bill.

Use installed local Postgres for lightweight checks and existing CI for service containers and heavyweight build checks. The Mac was down to about 2.9 GiB free at planning time. Do not rebuild local Docker images under the current hosting preference; use a temporary remote test service if the PowerSync service cannot run within the available setup. Keep production database settings and paid provisioning outside this pilot setup.

The deliverable was reproducible pilot code, a results table separating passed, failed and untested cases, and one recommendation with remaining risks. PowerSync was the initial hypothesis because more replication machinery is provided. The pilot supported it as the preferred integration candidate; the user subsequently selected it. Migration of tasks/projects and their Today, Week and search views is tracked above, with one durable sender owning each migrated write.

### Completed pilot evidence

Work is in [draft PR #437](https://github.com/opencore-x/lucidity/pull/437), branch `ankitsejwal/offline-first-mobile-app`. Separate agent branches are `pilot/powersync` and `pilot/watermelondb`; their Git worktrees live under this workspace's ignored `.context/pilots/`. These are Git worktrees, not additional Conductor sidebar workspaces.

- PowerSync uses its published service 1.27.0 with PostgreSQL storage, Node SDK 1.1.1 and real SQLite. Replication is real, not a mocked stream. Native adapter versions are RN SDK 2.3.1 and OP-SQLite 18.2.5.
- WatermelonDB uses SDK 0.28.0 with its official Node SQLite adapter and a custom Postgres pull/push backend. Native checks use the asynchronous SQLite adapter (`jsi:false`) and a simdjson Podfile plugin.
- Both headless suites exercise 1,000 tasks and separate 10,000-task measurements. Both adapted implementations pass the 17 functional cases locally and in fresh CI PostgreSQL. WatermelonDB's baseline passed 14; its missing recovery and identity-preserving Undo behavior required additional application code. Keep the baseline results when evaluating the adapted implementation. Cross-review also found and fixed a delete-between-pull-and-push resurrection race in its custom backend.
- The native apps are small adapter probes pinned to Expo 57.0.21 / RN 0.86.3. CI must build, launch, terminate and reopen the same committed SQLite record. Those checks do not prove native replication, the task editor, Clerk account switching or production API integration.
- [CI run 37310073122](https://github.com/opencore-x/lucidity/actions/runs/37310073122) on implementation commit `984dcdb2` passed both backend suites and all four iOS/Android compile/launch/terminate/reopen checks. PowerSync Android passed on attempt 2 after an emulator ADB connection closed before app launch on attempt 1. Earlier runner disk failures were fixed in `c0b5af07`. WatermelonDB's Android emulator reported System UI/Google services ANRs before app launch, while both pilot processes produced successful durability evidence; these checks do not measure UI responsiveness. [Regular repository CI](https://github.com/opencore-x/lucidity/actions/runs/37310073094) also passed.
- The saved native JSON includes CI run, attempt, artifact ID and source commit. A rerun can leave multiple artifacts with the same name; use the recorded artifact ID when retrieving the exact evidence. Final documentation/evidence commits do not change the tested executable code.
- The local isolated PostgreSQL cluster under `.context/sync-pilot/postgres` on port 55085 and candidate dependencies remain available. The API implementation tests use a separate `lucidity_sync_test` database in that cluster. Do not migrate the release app based on headless pass counts or native adapter probes alone.

Candidate source and detailed evidence belong under `spikes/mobile-sync/{powersync,watermelondb}/`. `node spikes/mobile-sync/report.mjs spikes/mobile-sync/results` validates the shared result IDs and combines headless results with the saved native CI evidence. Each native result includes its source commit, CI run and attempt. Running without the argument reports the headless results alone and leaves native rows blocked. The existing app's occurrence-specific completion and Trash/restore contracts should be reused during integration. The pilot backends intentionally implement only the synthetic subset needed to compare engines.

| Evidence | PowerSync | WatermelonDB |
| --- | --- | --- |
| Synthetic SQLite/Postgres sync cases | 17/17 passed | 17/17 passed after adaptations; baseline 14/17 |
| iOS native compile/write/restart | Passed | Passed, asynchronous adapter |
| Android native compile/write/restart | Passed on retry | Passed, asynchronous adapter |
| Unsigned iOS simulator app contents | 58,079,953 bytes | 53,918,183 bytes |
| x86_64 Android release APK | 28,825,842 bytes | 26,536,614 bytes |
| Full Lucidity task UI, native network sync and Clerk transitions | Untested | Untested |
| Phone performance, battery and background behavior | Untested | Untested |

Both candidates pass the 19 prototype cases. The size figures describe different native packaging formats and are not store download sizes or incremental costs in Lucidity's existing app. Desktop timing boundaries differ, so this pilot does not establish a performance winner.

### Selection rationale

PowerSync is selected for the task-screen integration, with the hosting tradeoff below recorded. Lucidity has mobile, API, web and MCP writers; PostgreSQL change capture and distribution are substantial parts of the system that PowerSync already provides. Its real service worked in this pilot, and its local queue retained edits across crashes, rejected uploads and client upgrades. We still own domain commands, permissions, receipts and recovery UX.

WatermelonDB is a viable alternative when preserving request-driven hosting and Neon scale-to-zero is the deciding constraint. Its SDK worked with the same runtime, and the adapted backend passes the same functional cases. The extra responsibility is concrete: consistent cursors, deletion history, permission fan-out, changes from every writer, and retry races such as the resurrection bug found during review. The pilot's globally locked change cursor also needs a production concurrency design before scaling.

For migrated task screens, reads come from the chosen local database and a successful save means a committed local write. The SDK owns pending task changes and retry state; do not place a second task outbox around PowerSync's CRUD queue or WatermelonDB's dirty records. The existing Card Studio sender continues to own its separate domain until that domain is explicitly migrated.

The next acceptance gate is a complete native task flow: read initially synchronized tasks, create/edit/complete/trash/restore while offline, terminate/reopen, reconnect and observe another client. Wire that flow through the existing occurrence and Trash services, then exercise real Clerk sign-in expiration and account switching with in-flight uploads. Phone performance, battery/background behavior, recovery UI, retention and the full recurrence/permission model remain untested. Desktop timing boundaries differ between these harnesses, so their timings do not establish an engine performance ranking.

### Hosting assumptions to verify before deployment

The existing account and hosting preferences remain in the shared hosting memory; no new service has been provisioned. PowerSync's persistent logical replication subscriber keeps a Neon compute active while connected, according to [Neon's scale-to-zero documentation](https://github.com/neondatabase/website/blob/main/content/docs/introduction/scale-to-zero.md). WatermelonDB can use request-driven synchronization through our API, though frequent polling can also prevent sleep. This is a deployment tradeoff, not a measured bill from the local tests.

[PowerSync Cloud](https://powersync.com/pricing) currently offers a free tier (50 peak clients, 2 GB/month synced, 500 MB hosted, deactivation after a week of inactivity) and Pro from $49/month. As an illustrative paid deployment, continuous 0.25 CU Neon compute at the published [Launch rate](https://github.com/neondatabase/website/blob/main/content/docs/introduction/plans.md) of $0.106/CU-hour is about $19.35 for 730 hours, or about $68.35/month with PowerSync Pro before storage, traffic, API hosting and taxes. This does not establish our account's actual rate, workload or incremental bill. Self-hosting PowerSync removes that Cloud subscription but adds an operated sync process and storage; the local npm service proves feasibility, not production capacity. WatermelonDB avoids a separate replication service and shifts cursor correctness, tombstones, permission fan-out and change capture into code we maintain.

## Implementation record — 17 September 2026

This historical section describes Card Studio. Its custom outbox/TanStack
projection remains in that domain; PowerSync owns the task domain described above.

- One account-keyed `CardStudioProvider` owns hydration, reads, foreground refresh,
  and background sending. `CardStore` projects pending commands over confirmed
  data, including edits made while another response is in flight.
- `expo-sqlite` stores the confirmed snapshot, pending operations, and viewed
  faces in one atomic row per API/account. Legacy JSON read snapshots are imported.
  WAL and `synchronous=FULL` are enabled. Invalid durable records block writes;
  storage failures are surfaced rather than interpreted as an empty queue.
- Flips animate locally and remember the viewed face on the device. Explicit
  gallery style remains the account default. Gallery add+style is a single command.
- Preferences and explicit habit check-ins are durable; focus commands and habit
  creation/editing still require server confirmation. Their returned data updates
  the local view without waiting for an aggregate refetch.
- `POST /api/card-studio/sync` commits the effect and account-scoped operation
  receipt together using a single PostgreSQL statement. Repeated delivery returns
  its original acknowledgment, including after another device makes a newer edit.
- Migration `0039_card_sync_receipts.sql` is applied to the configured Neon
  database. Existing queued receipts are retained for the account lifetime.
- The current sender processes commands sequentially and uses bounded requests,
  backoff, and foreground retry. Failed entities can be retried or discarded;
  unrelated entities remain eligible. Coalescing unsent commands and parallel
  sending across entities are future optimizations under #25, not implemented here.
- Logout stops sending; records remain scoped on the device so returning to the
  same account can resume. Account deletion/storage retention policies across all
  data types still belong to the parent audit.
- Native runtime is **3** because SQLite is a new native dependency. Build a new
  development/store binary; do not send this JS to runtime-2 binaries.

Validation: 12 mobile synchronization tests and 8 real PostgreSQL API integration
checks pass; mobile/API types and changed-file lint pass. A local Xcode simulator
build was installed while retaining sign-in. Native checks verified SQLite cache
migration, gallery style changes, flipping Focus both ways with the API paused,
and Remove/Undo surviving termination/relaunch offline and draining after resume.
Test changes were restored to the exact original preferences. The signed iPhone build was installed on the paired iPhone 14 Pro; Android JavaScript
export also passes with development configuration. Android native acceptance remains outstanding. The repository's
Android twin audit reports 27 existing modules outside this change.

## Objective

Card navigation and presentation respond immediately. Personal changes survive
an app restart after being saved on the device and synchronize when the API is
reachable. Server responses and background refreshes must preserve newer local
intent. Introduce the contract through Card Studio before migrating other areas.

## Observed implementation

- Mobile already uses TanStack Query. Card Studio has JSON snapshots for cached
  reads but no durable queue for writes or optimistic mutation handling.
- `useStudioMutation` serializes preferences, habits, and focus writes under one
  scope. Its shared pending state disables unrelated controls. `onSettled`
  returns the aggregate invalidation promise, extending pending through refetch.
- The current local flip implementation waits for a preference response before
  starting its animation. This directly puts network latency into flipping.
- Browsing gallery variants does not submit preference changes. The screen reads
  an aggregate snapshot. Its GET also ensures default preferences exist and
  settles expired focus sessions on the server.
- Each `useCardStudio` consumer installs its own hydration, persistence, and
  foreground effects. TanStack shares the query cache and deduplicates in-flight
  requests, but these extra effects are unnecessary work.
- The journal has a separate file-backed upload queue. It provides a useful
  precedent, but its best-effort persistence and overflow policy are unsuitable
  as the contract for saved user settings. Do not copy it into every feature.

These findings establish network dependencies; they are not latency benchmarks.

## Interaction policy

| Interaction | Visible behavior | Persistence and synchronization |
| --- | --- | --- |
| Flip a card | Animate immediately using mounted content | Remember the viewed face locally; an explicitly chosen gallery style remains the account default |
| Browse gallery / open information | Render available local data immediately | Refresh stale data in the background; browsing does not modify preferences |
| Add/remove, choose default style, reorder | Update the deck and gallery together immediately; keep Undo available | Persist the change and its pending operation together, then synchronize |
| Habit check/uncheck | Update immediately | Queue an explicit checked value for the habit/date |
| Create a habit | Show the local item immediately | Use a stable client ID and server deduplication before enabling retries |
| Focus start/pause/resume/end | Respond with a local timer and explicit sync state | Requires a timestamped session contract and cross-device reconciliation first |
| GitHub / weekly readouts | Keep cached content visible during refresh | Fetch on the appropriate freshness policy; first load can show a placeholder |
| OAuth connection / permission-dependent action | Show genuine pending, success, or failure | Completion depends on confirmation from the service |

Separating viewed face from default style is a proposed product rule. A flip need
not be an account settings write. If remembering the last face across devices is
desired instead, enqueue the final face in the background; animation still
starts locally. Repeated flips must never wait for a server response.

## Components and ownership

1. **Local view state** owns animations, selection, and temporary previews.
2. **TanStack Query** continues to provide shared query results, freshness,
   request deduplication, and background refreshes.
3. **A shared SQLite store** holds confirmed records plus an outbox: pending
   operations that still need server acknowledgment. Commit each durable local
   edit and its operation in one transaction. Use `expo-sqlite`; verify the
   installed native runtime and plan a development build when adding it.
4. **One synchronization coordinator** owns sending, retrying, acknowledging,
   and reconciling operations. Feature components dispatch typed commands and
   consume state; they do not each install a sender or foreground listener.

For migrated data, the displayed value is the confirmed value with pending local
operations applied. TanStack receives that projection. It is not an independent
authority for the same mutable records. A refresh updates the confirmed value
and reapplies outstanding edits, so an old response cannot undo a newer tap.

TanStack also supports persisted mutations. That is a viable smaller design for
a limited set of settings, but it does not define operation identity, server
deduplication, conflict policies, or atomic local edits for us. For the intended
shared foundation, choose the explicit outbox as the sole durable retry owner;
do not run both systems against the same writes.

## Delivery and reconciliation rules

- Every operation has a versioned payload, stable ID, account/environment scope,
  affected entity, and base server revision where relevant. Credentials are
  obtained at send time and are not stored in operation payloads.
- The server accepts retries safely, recording operation IDs and acknowledgments
  atomically with changes. A response lost after a commit must not create a
  second habit or reapply an old preference later.
- Queue explicit intent such as `style = act` or `checked = true`. Avoid retrying
  toggles or replacing a complete preferences document from an old snapshot.
- Preserve order for dependent operations on the same entity. Independent
  entities can sync concurrently. Combine superseded, unsent preference edits
  when safe; never rewrite an operation already in flight.
- For personal preferences, merge changes to independent fields. On a stale
  same-field revision, fetch current state and reapply the outstanding explicit
  local intent before resubmitting. The latest accepted edit wins, which means a
  reconnecting device's old intent can win; document that tradeoff. Undo is a new
  explicit operation. List ordering needs a separately tested move/rebase rule.
- Preserve offline edits on temporary network errors and retry with backoff and
  jitter. Resume on foreground/reconnection. Do not depend on iOS running the
  sender after the app is terminated.
- Pause for expired authentication. A different signed-in account must never
  receive the previous account's queued operations. Define logout retention and
  clearing explicitly before rollout.
- Permanent validation or access failures become actionable failed operations.
  Reconcile only the failed intent and preserve later edits. Never silently
  discard saved work or blindly restore an old whole-cache snapshot.
- A disk write failure means the change is not durably saved. Show that failure;
  do not label in-memory changes as saved on the device. Enforce backpressure
  instead of silently deleting old operations when storage is exhausted.

## Focus needs a separate contract

The current API timestamps start/resume using server receipt time and computes
elapsed time on pause/end. Replaying these requests much later would change the
recorded duration. A generic durable queue cannot repair that behavior.

Before supporting offline focus commands, define stable session/event IDs,
ordered events, elapsed-time accounting across backgrounding/restart, acceptable
clock skew, and the resolution of two devices starting sessions. The server's
one-active-session rule must remain explicit. A rejected competing session
should preserve recorded local work for reconciliation rather than losing it.

## Refresh and interface behavior

- Bootstrap storage and connectivity/foreground subscriptions once per account.
- Keep preferences independently cached from habit/focus/weekly data. Update
  affected records from acknowledgments; refresh only affected queries when
  necessary. A background refresh must not keep an unrelated button disabled.
- First load without data can show loading. Cached content remains usable during
  refresh. Normal flips have no network spinner.
- Show a quiet sync indicator for prolonged pending/offline changes, with useful
  error details and retry controls when needed. Distinguish saved on device from
  synchronized. Never show synchronized before the server acknowledges.

## Incremental delivery and acceptance

1. Make flips local, remove network-dependent animation, and consolidate read
   hydration/foreground effects. Preserve existing server-confirmed behavior for
   data mutations until their durable path exists.
2. Add and test the shared store/coordinator plus server contracts for card
   preferences and explicit habit check-ins. Adopt instant local updates there.
3. Add stable creation IDs and the focus event contract. Migrate other features
   individually after their retry/conflict semantics are defined. The journal's
   migration is a separate change, preserving existing pending recordings.

Acceptance includes airplane mode followed by app termination/reopen, rapid
edits with delayed responses, a lost acknowledgment after server commit, edits
on two devices, switching accounts with pending work, disk-full failures, and
permanent API rejection. Focus additionally needs interruption and cross-device
session tests. Validate that gallery browsing emits no preference mutations and
that the flip animation begins without waiting for a network request.

## References

- [TanStack optimistic updates](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates)
- [TanStack mutation persistence and scopes](https://tanstack.com/query/latest/docs/framework/react/guides/mutations)
- [Expo SQLite persistence and transactions](https://docs.expo.dev/versions/latest/sdk/sqlite/)
