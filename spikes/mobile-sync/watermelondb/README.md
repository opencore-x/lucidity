# WatermelonDB task sync pilot

I ran WatermelonDB 0.28.0's real `synchronize()` implementation against its official Node SQLite adapter (`better-sqlite3` 13.0.3) and an isolated PostgreSQL 16 backend. After the application adaptations below, all 17 headless acceptance cases passed. The 23 executable assertions include protocol and Undo checks. iOS and Android are separate gates; the native app is ready, but this directory's results do not establish either platform's compatibility or mobile task workflows.

The original run passed 14 headless cases and exposed three gaps: remote deletion removed an unsynced edit, permission revocation removed pending intent, and a naive delete/recreate Undo changed task identity. That evidence is preserved in [acceptance-baseline.json](results/acceptance-baseline.json), from commit `8930b467`. [acceptance.json](results/acceptance.json) contains the adapted run, every acceptance case, commands, versions, and measurement limits. Passing test assertions in the baseline log means the observed failures were reproduced, not that the acceptance requirements passed.

The package is independent of the monorepo install and uses synthetic fixtures from `../fixtures.mjs`. The server refuses connections outside localhost or to a database not named `pilot_watermelon`. It creates only its `watermelon_pilot` schema. `npm test` resets that synthetic schema between cases and exits nonzero on assertion failure.

```sh
cd spikes/mobile-sync/watermelondb
npm ci --workspaces=false
PILOT_DATABASE_URL=postgresql://sync_pilot@127.0.0.1:55085/pilot_watermelon npm test
npm run probe:native
```

Any disposable local PostgreSQL 16 server with that database name works, including CI on port 5432. These tests use an ephemeral loopback HTTP port to avoid other workspaces. `PilotBackend.listen()` defaults to the allocated pilot port 55082 for a manual harness. No Neon settings, production tables, or release application files are involved.

**What the library supplied:** SQLite transactions, reactive models and queries, durable dirty flags, pull/apply/push orchestration, protection for edits made during an upload, schema migrations, and a per-column client-wins conflict policy. Three repeated same-field conflicts converged on the last reconnecting client's title. A server edit to one column and an offline edit to another both survived.

**What I implemented:** `src/backend.mjs` and `src/backend.sql` are 183 lines of pilot backend/schema, before production integration. Every pull and write takes a transaction lock on one clock row, so revision order follows commit order. Account-addressed change records carry upserts and tombstones, including grant/revoke events. Push validates ownership and relationships, rejects stale revisions with 409, and commits accepted writes together. Permanent per-record rejections use the SDK's `experimentalRejectedIds`, leaving those local rows recoverable while unrelated tasks sync. The test checks rollback after a conflict and verifies a pull cannot skip a transaction that was committing when the pull began. This deliberately simple global lock and unbounded change history need a production scaling/retention decision.

The recovery adaptation stores changed-field intent in a local-only Watermelon collection in the same SQLite batch as each task write. Capturing only before a pull would leave a race: another edit can land before the SDK applies remote deletion. The test makes exactly that edit and verifies its newest title survives deletion and reopening. Recovery records are removed from outgoing changes, never accepted by the backend, and remain scoped to the account's database. `recoveries(client)` exposes the saved intent for copy/export; it does not recreate a task after access is revoked. A product recovery screen and retention policy remain to build.

Undo uses application `deleted_at` and `deletion_batch` columns instead of the SDK's irreversible `markAsDeleted` for user-facing trash. `trash()` changes the root and eligible descendants in one local batch, and restores only that deletion batch. Tests cover Undo before synchronization, after synchronization and reopening, stable parent/subtask IDs, separately deleted children, and restoring the parent first. Final server deletion still uses SDK tombstones. These adaptations plus account-session guards added 71 net lines to the 72-line original client, and two schema entries. They are extra application work, not features WatermelonDB automatically gave us.

Recurring completion uses an immutable command row carrying the captured synthetic occurrence number and a PostgreSQL unique `(task_id, occurrence)` receipt. Two clients completing the same occurrence, including a lost successful response, advanced it once. Future/invalid occurrences are rejected before consuming a receipt. The daily-only counter model demonstrates retry behavior; it is not Lucidity's full recurrence implementation.

Lucidity already has [occurrence-specific updates](../../../apps/api/src/routes/taskOccurrences.ts), explicit occurrence completion in [tasks.ts](../../../apps/api/src/routes/tasks.ts), and [identity-preserving trash restoration](../../../apps/api/src/routes/taskTrash.ts). A real integration should route domain commands through those existing behaviors, including their authorization, activity, reminders, deletion windows, timezone rules, and recurrence versions. This pilot maps the shared synthetic occurrence UUID to a counter and uses small independent validators; it does not import all of `@lucidity/shared`. The title limit matches its 500-character rule, but fixtures omit Inbox/null projects, assignments, milestones, ordering, and many other fields. Initial task IDs in shared fixtures are UUIDs; some scenario IDs are readable test strings. Production must retain the app's UUIDv7 contract.

The external-writer case uses an API-style mutation through the pilot's event writer and checks recursive deletion on both clients. It does not prove that existing Lucidity API, web, or MCP writes automatically enter the ledger. Every production writer needs that integration, or database-level capture. Authentication here uses three synthetic bearer values. Account filenames, membership filtering, and an account change during synchronization were exercised; Clerk refresh, saved-account navigation, and mobile background scheduling were not.

The final run measured 1,000 and 10,000 rows on this Mac using Node, with timings and JSON-body byte counts in the results artifact. They are single samples of SDK/storage work, not phone launch or UI performance. There is no native app-size measurement yet. The process durability test really sends SIGKILL, starts a fresh process with an unreachable API, and finds the saved task and pending edit. Disk failure uses SQLite `max_page_count` to provoke a real `SQLITE_FULL`, not a mocked adapter error; actual mobile filesystem exhaustion and UI save feedback remain untested.

The native adapter gate is in `native/`, pinned to Expo 57.0.21, React Native 0.86.3, and React 19.2.3. It has its own lockfile, app ID `my.lucidity.syncpilot.watermelon`, an iOS simdjson plugin, and an actual asynchronous native SQLite adapter (`jsi: false`). Static inspection found that WatermelonDB's optional iOS JSI installer still accesses the legacy `RCTCxxBridge.runtime`; RN 0.86.3 retains that declaration, but neither fact proves runtime compatibility. JSI is deliberately outside this adapter gate. No package source was patched.

```sh
cd native
npm ci --workspaces=false
npx expo prebuild --no-install
# On a build host with sufficient disk, install pods and build/launch iOS,
# or build/install the Android app. Native commands are coordinated by the parent pilot.
```

On its first launch, the app commits a marker and emits `NATIVE_SQLITE_PASS {"restored":false,"markerId":"..."}`. It saves the same JSON in Expo's document directory as `sync-pilot-native.json`. A successful fresh second process must emit `restored:true` with the same marker ID; an exception emits `NATIVE_SQLITE_FAIL`. This only proves adapter build/write/read/restart. It does not run the whole task acceptance suite on a phone, and it is not a task-list/editor UI.

WatermelonDB requires no separate replication service in this design. The pull/push API and ledger could share Lucidity's existing app/Postgres hosting, with no always-connected replication reader. That avoids one specific source of continuous database activity, but polling clients and added ledger writes still cost compute. No hosted cost or Neon scale-to-zero behavior was measured. The Node test timings cannot choose a winner against a different native runtime. My recommendation is to keep WatermelonDB in the comparison until both candidates pass native gates and the real task workflow, then weigh this backend/retention work against PowerSync's service and billing requirements.

References: [official Node/native installation](https://watermelondb.dev/docs/Installation), [pull/push backend contract](https://watermelondb.dev/docs/Sync/Backend), [conflict implementation](https://watermelondb.dev/docs/Implementation/SyncImpl), and [RN 0.86.3 bridge declarations](https://raw.githubusercontent.com/facebook/react-native/v0.86.3/packages/react-native/React/Base/RCTBridge%2BPrivate.h). The installed 0.28.0 SDK source was checked because the documentation site labels itself 0.27.1.
