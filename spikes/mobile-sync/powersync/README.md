# PowerSync pilot

I ran the actual PowerSync service against isolated PostgreSQL 16, with two Node SDK clients backed by persistent SQLite. All 17 headless cases passed, including SIGKILL/reopen, a lost server response, SQLITE_FULL, and retained edits from an outdated client. The original Expo adapter probe compiled, launched, committed a record and restored it after termination on iOS and Android in CI. The expanded native fixture now imports Lucidity's task modules directly; its current CI artifacts, rather than those earlier adapter results, establish the coverage below.

This is synthetic task/project code outside Lucidity's release app. It does not use production credentials, provision hosting, or change the app's database.

## Run it

The machine needs Node 24, PostgreSQL 16 with `wal_level=logical`, and two empty databases named `pilot_powersync` and `pilot_powersync_storage`. The local role needs replication, publication, table and schema privileges. The source publication is limited to pilot projects/tasks/memberships. Use a dedicated cluster. Setup truncates only the allowlisted source pilot database, resets its inactive PowerSync replication slots and the dedicated storage database’s powersync schema, then recreates the synthetic fixture; it refuses non-local hosts and unrelated database names.

```sh
cd spikes/mobile-sync/powersync
npm ci
# Defaults use the local, trust-authenticated pilot cluster on port 55085.
# These variables support a separate CI cluster on port 5432:
export PILOT_DATABASE_URL=postgresql://sync_pilot:pilot-local-only@127.0.0.1:55085/pilot_powersync
export PILOT_STORAGE_URL=postgresql://sync_pilot:pilot-local-only@127.0.0.1:55085/pilot_powersync_storage
npm run pilot
npm run performance
```

Each runner seeds a fresh fixture, generates a local RSA test key, starts PowerSync on 55081 and the write API on 55083, waits for readiness, runs the checks, and stops its own child processes. It refuses occupied ports before seeding. Keep the service and API logs under `.runtime/`. Keys and SQLite files are gitignored. `npm test` runs only acceptance against an already-running service/API. The service is the published `@powersync/service-image` Node CLI, with PostgreSQL bucket storage; Docker and MongoDB are unnecessary for this pilot.

The native acceptance fixture runs through `.github/workflows/mobile-sync-pilot.yml` on disposable iOS simulators and Android emulators. Its ID remains `my.lucidity.syncpilot.powersync`, with Expo 57.0.21, RN 0.86.3, PowerSync RN 2.3.1 and OP-SQLite 18.2.5. It imports the current `apps/mobile/lib/local-sync` schema, stores, recurrence, recovery, SQL queries and upload connector through Metro, rather than copying their implementation. The runner supplies each launch's config file; launching the fixture manually without that file reports an error.

Pull requests and default manual runs compile only the selected PowerSync native fixture. Enable `include_watermelon` in a manual workflow run to rebuild both native candidates. Earlier Watermelon native comparison evidence is retained, and the inexpensive headless comparison still runs for both candidates.

Six process launches cover offline project/milestone/task/subtask creation, reactive reads, edit and descendant dates, completion and captured recurring Undo, Trash and restore, search and reorder, preserved operation identities, separate account databases, HTTP reconnect, lost-response replay, expired authentication, rejected-write recovery, retry/export/copy/discard, and an account change during an upload. The final two launches use a separate database with the original task/recovery schema: the HTTP fixture records a command and drops its response, the native process terminates, and the next launch upgrades to the current production schema before replaying the identical command. The upgrade must retain pending metadata and legacy recoveries, add the new local tables, preserve a newer fractional-position edit, and drain the queue. This covers additive client schema evolution, not an SDK binary upgrade or a store update. Android uses airplane mode with Wi-Fi off for the first two launches. iOS Simulator has no physical airplane-mode control, so both launches run before the local sync endpoint starts listening. The HTTP fixture verifies identical retries and receipts. It does not run Clerk or the PowerSync download service.

The runner writes per-phase JSON, HTTP receipts, a screenshot and `result.json` under `native/.evidence/<platform>/`, including source revision, package versions and coverage limits. These tests establish native task-module behavior. Full Lucidity screens, real Clerk cached-session startup, source-to-device replication and physical phone performance remain separate acceptance checks. No local Xcode or Gradle build was attempted on the nearly full Mac; compilation and emulator execution belong to CI.

The recovery launch also seeds a separate database with 1,100 daily recurring tasks and at least 11,000 occurrences, closes and reopens it, then measures the production first-page query three times and the current-day recurrence clock refresh once. This database never receives a connector. `performance.json` records each timing, the refresh SQL statement count, SQLite file/WAL sizes after close, native OS and Hermes runtime, package versions, source revision, and schema/query/recurrence source hashes. The first query retains OS filesystem caches; these simulator/emulator observations are not physical phone or cross-engine performance claims. The 120-second phase deadline bounds fixture execution without treating timing as a performance threshold.

## What the engine supplies and what I added

PowerSync supplies local SQL reads, transactional write tracking, the persistent CRUD queue, protection of newer pending changes while remote state arrives, and PostgreSQL-to-SQLite replication. Access-scoped auto-subscribed buckets sync both projects before any screen is opened. The upload callback sends the real queued operations through the test API; it never simulates the PowerSync stream.

I added an account-scoped API receipt per stable SDK client/operation ID, in the same PostgreSQL transaction as the effect. I also added per-field patch handling (last server-accepted value wins for the same field), validation and membership checks, dependency ordering, recursive due-date propagation, explicit restore metadata, and captured-occurrence completion. The client archives permanently rejected payloads in a local-only SQLite table before completing their upload transaction. That table is recoverable intent, not a finished recovery UI. Temporary 401/426/network errors leave the queue untouched. Separate account filenames and server rules isolate account data; this does not test Clerk sign-out while an upload is in flight.

The pilot API is deliberately narrow. It covers daily recurrence, three fixture account roles and the fields needed for comparison. It does not reimplement Lucidity's full occurrence history, 30-day Trash retention, project privacy, activities, reminders or all recurrence frequencies. Lucidity already has occurrence-specific `PATCH /:taskId/occurrences/:occurrenceId` in `apps/api/src/routes/taskOccurrences.ts`, and authorized `POST /:id/restore` plus Trash in `apps/api/src/routes/taskTrash.ts`. Integration should route queued commands into those existing semantics and shared validation. Required additional work is stable client creation IDs, effect+receipt transactions around those commands, a versioned upload envelope, token issuance for PowerSync, complete access-scoped replication rules and a recovery UI. The pilot's hard-delete/restore and stale-occurrence rejection are smaller approximations, not replacements for the shipped contracts.

## Results and limits

`results/headless.json` records all 19 shared acceptance IDs, tested versions, commands and specific outcomes. Seventeen passed in Node with the real service. The headless JSON retains blocked native rows because that harness cannot establish native compatibility; separate CI evidence now passes both native rows. `results/performance-10000.json` is a separate 10,000-task run. None of these timings are phone measurements.

| Measurement | Mac Node SDK, 10,000 tasks |
| --- | ---: |
| Initial sync | 184 ms |
| Reopen and read all tasks | 106 ms |
| Local insert | 5.2 ms |
| Reconnect until observer sees write | 57 ms |
| SQLite after closing/checkpointing | 12,189,696 bytes |
| Compressed service response bytes, tested client streams | 499,308 bytes |

The 10,000-task performance run used a fresh client and waited for the service’s source snapshot to be ready before timing the client; the byte total includes that client's initial and reconnect streams, excluding transport headers. The upload body was 353 bytes. The 1,000-task suite measured an 84 ms reopen, 0.4 ms local insert and 58 ms reconnect; use the checked-in JSON for the exact latest values. File size is measured after close so it includes checkpointed WAL contents. The native probes measured 58,079,953 bytes for the unsigned iOS simulator app and 28,825,842 bytes for the x86_64 Android release APK. These are different packaging formats, not store download sizes. Mobile battery/background behavior remains unmeasured. Results are single-machine samples without statistical or cross-candidate performance conclusions.

The SDK RN package's peer range accepts OP-SQLite>=17.1.0 and<19.0.0. The official example currently uses Expo 57 and RN 0.86.0, which is encouraging source evidence, not proof for our exact build. No dependency patches were made. One installation initially hit ENOSPC; after removing only the incomplete install and regenerable caches, installation and the real service succeeded. Installed headless dependencies occupy about 447 MB. A full mobile task flow, complete production authorization model and recovery UI remain selection gates.

Sources checked 5 October 2026: [RN setup](https://docs.powersync.com/client-sdks/reference/react-native-and-expo), [upload integration](https://docs.powersync.com/handling-writes/writing-client-changes), [published PostgreSQL storage module](https://www.npmjs.com/package/@powersync/service-module-postgres-storage), and [official Expo example](https://github.com/powersync-ja/powersync-js/blob/main/demos/react-native-supabase-todolist/package.json).

Native evidence is saved under `../results/native-{ios,android}-powersync/`, with source commit, CI run, attempt and artifact IDs. From the repository root, run `node spikes/mobile-sync/report.mjs spikes/mobile-sync/results` to combine the headless and native evidence. Android passed on attempt 2 of [CI run 37310073122](https://github.com/opencore-x/lucidity/actions/runs/37310073122); attempt 1 stopped at an emulator ADB connection failure before app launch. Use the recorded artifact ID to retrieve the successful result, since the run retains two artifacts with the same name.
