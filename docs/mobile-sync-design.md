# Mobile interactions and synchronization

Status, 6 October 2026: **production PowerSync is live; sync-enabled beta 0.9.0 is building/submitting**.
Track Lucidity **M13: Local-first sync**, under existing parent **#25**. The task
service is authoritative. Notes/iCloud and Card Studio retain their own contracts.

## Current implementation checkpoint

- Hosting/offline-project PR #443 is merged at `606ac722`, with history preserved.
  Release PR #446 is merged at `96575965`, with separate beta-activation and
  version commits. Current branch is `release/mobile-0.9.0-local-sync`; store
  artifacts use exact source `96575965822319e09821496139d6ea99eea71c79`.
  The offline plain-project implementation is `72d5c5a0`; hosted/native receipts
  are `938d7695` / `ed4d47d9`. All 457 mobile unit tests, 46 real SQLite checks,
  mobile types and branding pass. #491 and #492 are complete; release #493 is open.
- Production API **remains on Render**, source `8d5845e5`, deployment
  `dep-db2imtd9fdbs739ia4cg` live at 17:16 UTC. Only its two sync configuration
  variables were added. API health/JWKS return 200; anonymous credentials return
  401. Migrating the production API is outside #491 and remains in broader #471.
- The tested PowerSync 1.27.0 image `lucidity-powersync:43fbef7f` and private
  PostgreSQL storage run on the approved Singapore $12/month DigitalOcean host.
  `Caddyfile.production` serves `https://sync.lucidity.my`; readiness returns 200.
  Neon production logical replication is enabled, with dedicated `lucidity_sync`
  credentials and slot `powersync_1_fe8c`. Five projection tables completed their
  initial snapshot. This subscriber keeps production Neon compute awake.
- Hosted native acceptance passes on iOS Simulator and Android Emulator, including
  offline task creation/restart, account isolation, revoked edits/recovery, and
  creating usable plain projects with tasks before reconnecting. Project/task UUIDs
  remain stable; server-assigned IIP-1 / AIP-1 arrive automatically. These are real
  native executables with verified fresh bundles, not new store binaries or
  physical-device battery/background results.
- Staging API/PowerSync/storage are stopped. Storage backup is protected at
  `/opt/apps/backups/staging-sync-storage-20261006.sql.gz`; its volume/configuration
  and source data remain. Only confirmed inactive staging slot `powersync_1_2d8e`
  was dropped. Neon internal slots were untouched. Both staging hostnames return
  503. A future staging run must use fresh sync storage and a fresh snapshot,
  coordinated with its source slot; do not restart the old bucket volume blindly.
- The [production read-only snapshot check](../infra/powersync/test/results/production-2026-10-06.json)
  passes exact authorized projections for both accounts with zero SDK errors. The
  signed-in account obtains its JWT from the real API; the other uses a short-lived
  infrastructure-signed token because it has no active Clerk session.
- Beta profiles now enable sync; the public production profile stays disabled.
  iOS 0.9.0 (1206), EAS `c0cc04f0-3b13-49b0-ba14-abc2ebe83b97`, is built and its
  original signed artifact passes verification. Its queued EAS submission was
  canceled, then the same IPA was uploaded directly with Apple validation/upload
  success. App Store build `5242d0d4-9986-4137-8a1a-430e5d629f09` is VALID /
  IN_BETA_TESTING. Android 0.9.0 (1205), EAS
  `a82a7cbe-a234-4c40-89d4-a8310c3c002d`, is queued. TestFlight 0.9.0 is available; physical installation is unverified.
  Older TestFlight 0.8.0 (1205) disables sync; Play internal is
  still 0.7.2 (1203). Do not request duplicate builds. Protected status, artifact
  verification and submission helpers are under `.context/release-0.9.0/`.
- Next: wait for EAS, verify the Android signed artifact, submit that exact build,
  then verify the Play internal track. Finish #493 and
  record the actual store result. Physical installation remains unverified.
- The owner chose to test sync for a couple of days before moving the production
  API from Render to DigitalOcean. Existing #471 is updated and reused, with no
  duplicate task or API cutover. Assess trial behavior and host capacity before
  the move; Neon remains the source database.
- GitHub Actions is blocked by account billing. The owner declined payment;
  the existing Mac mini runner task is separate. Use the retained remote image
  and actual local/hosted acceptance evidence. No local Docker build is needed.
  Secrets stay outside Git; protected working evidence is under
  `.context/digitalocean-sync/`. Shared account facts stay in the hosting memory.

### Historical staging evidence, 6 October (superseded by the checkpoint above)

- Branch `infra/digitalocean-sync` starts from main `43fbef7f`. Host bootstrap is
  committed in `55ddda69`, isolated Compose/HTTPS configuration in `e6565e6e`.
  The approved Singapore $12/month host is `opencore-apps-sgp1`,
  `68.183.179.14`; see [the deployment runbook](../infra/powersync/README.md).
  Key-only SSH, firewall, Docker/Compose/Caddy, swap and monitoring are verified.
  The idle memory measurement is not a service-capacity result.
- A fresh PowerSync 1.27.0 image from reviewed main `43fbef7f` passes all 14
  real replication assertion groups, including JSON-null equality. The image's
  embedded rules/config hashes match that source. The run used disposable local
  PostgreSQL on a temporary DigitalOcean builder, not Neon or GitHub Actions.
  The [build receipt](../infra/powersync/test/results/digitalocean-2026-10-06.json)
  records the verified image loaded on the host and retained archives. The
  builder/firewall/tag are deleted; only the $12/month host remains. No staged
  API or sync process was running at that build checkpoint; both staging services
  are now healthy as described below.
- The owner declined GitHub payment; the existing Mac mini runner task remains
  separate. No GitHub billing changes or local Docker builds are authorized by
  this deployment. Use the tested remote artifact and retain its receipt.
- DNS and HTTPS are verified for `sync.lucidity.my`, `sync-staging.lucidity.my`
  and `api-sync-staging.lucidity.my`: DNS-only A records point to the host, TTL
  Auto, and certificate/hostname validation passes. The owner's existing DNS
  token was recovered from protected provider configuration and copied to
  Keychain; its location is recorded in the shared hosting memory. The older
  zone-specific token is invalid. No new Cloudflare token is needed.
- Neon CLI profile `lucidity` is authenticated with credentials in Keychain.
  Separate staging project `bold-block-88564894` (`lucidity-sync-staging`), branch
  `br-holy-haze-azbezmj0`, PostgreSQL 17 in Singapore, is fixed at 0.25 CU with
  default scale-to-zero. Logical replication is enabled **only on staging**;
  production remains unchanged. Normal Drizzle migrations from `43fbef7f` pass.
  SQL creation of the dedicated replication role succeeds without administrator
  membership, CREATE ROLE/DB or RLS bypass. Five projection grants/publication
  are installed. [Effective access checks](../infra/powersync/test/results/neon-permissions-2026-10-06.json)
  pass; `pgoutput` also reads a separate probe publication, and `wal2json` /
  `test_decoding` slot creation succeeds. The credential is trusted infrastructure,
  not a WAL isolation boundary. All audit objects/slots are removed. The staged
  service now connects with this role and completes its initial snapshot.
  Protected role URLs and the guarded SQL helper are under
  `.context/digitalocean-sync/`. Do not change production's project-wide
  replication setting before staging passes.
- Staging uses its own Compose project/storage, loopback sync port 8081 and API
  port 3002; the production sync hostname remains disabled. Commit `7e912934`
  adds the guarded staging API, with only task-related routes and no background
  workers. Real Clerk keys authenticate native testers; account deletion and
  unrelated integrations are blocked. API/PowerSync health probes pass.
- Commit `c31dbda6` adds the guarded hosted acceptance runner and its
  [ten-group passing receipt](../infra/powersync/test/results/hosted-staging-2026-10-06.json).
  Real Node SDK clients use the mobile SQLite schema, store and connector through
  public HTTPS. Offline project/task creation survives restart and syncs through
  Neon transactions; project numbering/moves, exact typed downloads, lost-ack
  replay, external SQL changes, 1,100-task snapshots and revocation/recovery pass.
  Final reconnect is 1.175 s and fresh bulk snapshot 3.304 s; no SDK errors.
  Synthetic API keys are revoked and absence verified. These are not native
  Clerk or physical-device results. Thirty host samples during preceding runs
  retain at least 1,144.8 MiB available RAM, use at most 0.8 MiB swap and show no
  PowerSync OOM kill; PowerSync peaks at 96.53% of one CPU during the burst.
  This is a short small-client rehearsal, not sustained multi-application capacity.
- The [eleven-group restart run](../infra/powersync/test/results/hosted-restart-2026-10-06.json)
  also passes: after stopping PowerSync and restarting its storage, a queued task
  uploads and a connected member resumes downloads automatically. Six SDK errors
  occur during the deliberate outage; the same volume survives. This does not
  establish native background-execution behavior.
- The [populated migration rehearsal](../infra/powersync/test/results/neon-backfill-2026-10-06.json)
  also passes on a separate disposable database in staging: 5,000 tasks,
  9,200 occurrences, 20 projects, 108 memberships and 100 milestones survive
  migration from 0060 through 0064 with exact task payload/audience equality.
  Wall time including container/Drizzle startup is 12.004 s; concurrent reads and
  writes have no errors, with maximum observed latencies of 396 / 1,092 ms.
  The synthetic rehearsal database is deleted and absence verified.
- The [hosted native receipt](../infra/powersync/test/results/native-hosted-2026-10-06.json)
  passes task creation/restart/reconnect on both platforms. iOS stopped task
  endpoints; Android used actual airplane mode with no route. Pending labels
  become HOP-1 / HOP-2 after automatic upload, with one server row each.
  Two authorized real accounts are isolated after switching; pristine Android
  retains a revoked offline edit in recovery and copies it to Inbox. The copy
  reaches an already-open pristine iOS list. Temporary real Clerk sign-in helpers
  were used only for second-account setup; normal bundles were restored for
  assertions. This reuses existing native executables, not a new store build;
  physical-device background/battery behavior remains unverified.
- The owner-approved #492 is implemented in `72d5c5a0`: new plain-name projects
  save immediately to local SQLite and become usable offline. A persisted routing
  choice preserves older HTTP captures and AI planning. An atomic local receipt
  prevents duplicate handoff after a crash, even after upload rejection; account
  and environment guards bind writes to the correct database. All 56 capture /
  SQLite checks pass, including a real SQLITE_FULL rollback; types pass and lint
  has only the existing getToken ref warning. The [hosted test](../infra/powersync/test/results/hosted-offline-project-2026-10-06.json)
  passes all ten groups using the new handoff. [Native acceptance](../infra/powersync/test/results/native-offline-project-2026-10-06.json)
  verifies creating a project, adding its task offline and cold-restarting on
  both platforms. Automatic reconnect produces IIP-1 / AIP-1 once each and updates
  both open native lists. Fresh bundles match tracked source; the native binaries
  are reused and store profiles still disable sync.
- Production preflight finds all migration timestamps present, including exact
  hashes for 0060–0064. Its 66 journal rows include an older extra entry; no journal
  was edited. Render's live API is now `8d5845e5`, with the same API/database/sync
  source as the tested artifact. Production replication and release sync flags
  remain off. Separate production secrets and validated proxy configuration are
  prepared; native project-creation acceptance now passes. Production API sync variables have
  been configured; its deployment is being verified before replication activation.
- Do not leave an unused staging subscriber running indefinitely; it keeps the
  staging Neon compute awake. Protected working evidence is under
  `.context/digitalocean-sync/`; credentials stay in Keychain/protected provider
  configuration, never this document.

| Task | Completed evidence | Staged rollout remaining |
| --- | --- | --- |
| #478 Retry-safe uploads | Account-scoped receipts; lost-ack and remote-Trash replay through the actual API | Hosted activation and mobile cohort |
| #479 Account replication | Authorized CDC projections; real two-account pending/in-flight switches on both platforms | Effective Neon role grants and staging |
| #480 Device reads | SQLite lists, details, search, counts, projects, milestones and occurrences; mounted native lists receive downloads | Staging dataset and release cohort |
| #481 Offline mutations | Atomic task/tree commands, creation, order, completion, recurrence, Trash and Undo; restart and automatic reconnect | Staging and native release |
| #482 Status/recovery | Native retry/copy/export/discard; mounted recovery updates; real SQLITE_FULL rollback | Staging and operational monitoring |
| #483 Native acceptance | 32 fixture checks on each platform; 12 Android and nine iOS full-UI check groups | Physical-device battery and release checks |
| #484 Hosted preparation | Pinned service, Compose, JWT/rules, monitoring/runbook; Neon plan and compute assumptions verified | Host capacity, effective grants, reviewed image and deployment under #471 |
| #485 Offline project numbers | Stable UUIDs, explicit pending labels, authoritative numbering, checkpoint/replay/concurrency regressions | Hosted activation and mobile cohort |
| #486 Merge and EAS builds | PR #437 preserves 127 commits; version PR #440; verified iOS 1205 and Android 1204 artifacts; API live; iOS in TestFlight | Android submission and staged activation |

### Current evidence and next action

The signed-in native acceptance checkpoint is `7070e760`. The later numbering
follow-up below adds UI/API fixes and focused regressions; its text change has
type/lint coverage and is compiled in the new store binaries.
Android full-UI evidence is committed in `0301e4ad`, iOS in `0fb9bd0e`, under
`spikes/mobile-sync/results/native-{android,ios}-full-ui/result.json`. Both
pristine application bundles are restored. Those acceptance runs used EAS native
executables from `38f8054c`; later JavaScript/Hermes bundles compiled locally.
Those runs were not fresh local native compilations or a store release. The new
EAS store binaries are recorded below. GitHub refused newer jobs
because of the account billing/spending limit; local acceptance did not require
changing billing or requesting another cloud build.

`fb0eb9b6` makes cancelled token acquisition reject promptly and lets the next
attempt bypass an abandoned SDK lookup. Healthy requests retain Clerk Expo's
zero-argument session-JWT-cache behavior. `7070e760` fixes live query invalidation:
the pinned SDK watches no tables when its `onChange` list is omitted, so the
provider explicitly watches task schema tables and the pending-command table.
A real SQLite/mounted QueryObserver regression failed before that fix and passed
after it; already-open native task and recovery screens now reflect changes.

- Automated checks pass: 456 mobile unit, 41 real SQLite, 391 API and two
  SQLite-to-real-API upload cases. Mobile types pass. The numbering follow-up's
  changed-file lint has no errors and four existing task-sheet warnings; the
  earlier account-provider check retains one existing effect warning. The actual
  PowerSync 1.27 service passes 14 strict source-projection assertion groups, including the
  corrected JSON-null rule. The fresh container acceptance recorded above now
  covers that correction; the older GitHub container artifact is superseded.
- Both full native fixtures pass 32 checks, including lost acknowledgment,
  process restart and additive schema evolution with the same SDK. Receipts:
  `spikes/mobile-sync/results/native-{ios,android}-full-app/`. Reopening a
  1,100-task / 11,036-occurrence sample and reading 50 rows took 50.96 ms on iOS
  and 101.27 ms on Android; clock refresh took 7.22/28.74 ms with five statements.
  These are simulator/emulator observations with OS caches retained.
- Android actual airplane mode covers cached startup after observed token
  expiries, offline parent/subtask edits, completion/Trash/Undo, recurrence and
  Today/Week/search/milestone reads. Final pristine source automatically drained
  three commands within 15.93 seconds of Wi-Fi restoration after a cold offline
  restart. Rejected edits survive and support recovery. Real account switches
  isolate pending work, including a held acknowledgment released after account B
  became visible in the same process. Returning to A replays the operation once.
- One earlier Android reconnect stalled for about eight minutes with no app API
  traffic. Its ten queued commands remained intact and later uploaded once.
  Subsequent unchanged-production and final-source automatic reconnect controls
  passed, including a 322.97-second cold offline hold. The original transient's
  root cause remains unresolved; token cancellation hardening is not presented
  as a proven causal fix.
- iOS full UI covers task edits/restart/Undo, recurrence, reconnect, sharing
  rejection recovery and both pending/in-flight real account switches. Final
  source also boots with Clerk transport unavailable, creates a task and retains
  it across a second cold process held offline for 120.497 seconds. The transport
  fault preserves real Clerk/providers; separately stopped API/PowerSync services
  cover direct native fetch. This is Simulator injection, not physical airplane
  mode. Pristine reconnect uploads the creation exactly once. A passive screenshot
  verifies an Android-created task reaches the already-mounted iOS list before
  any test activation, navigation, foreground event or Sync now action.
- iOS cold-process launch observations reached the cached account's Tasks tab in
  5.14 seconds with transport faults and 5.43 seconds with the pristine bundle and
  task services stopped. These include XCTest accessibility overhead and are not
  first-row or physical-device timings. Android's final cached-row observation
  was 4.25 seconds including UIAutomator, with activity launch measured separately
  at 1.36 seconds. No physical battery measurement or OS-terminated background
  upload guarantee is claimed.

Final disposable source has 39 operation receipts and 17 tasks. Account A's
local database and fresh SDK contain 16 authorized tasks; B retains its one
private task. Both accounts have zero pending commands and recovery items. The
last iOS proof compares B's current projection with its earlier authenticated
SDK snapshot, without claiming a new connection after that token expired. Both
owned devices and the API/PowerSync processes are stopped; app data and local
PostgreSQL databases are preserved. Protected raw evidence and screenshots stay
under `.context/native-acceptance/`; service scripts use ports 58081/58080.
Port 3001 belongs to another workspace.
Cleanup removed approximately 5.6 GiB of rebuildable simulator shared caches
before the final tests. A later cleanup of an inactive checkout's dependencies
and JavaScript compilation caches recovered another 1.37 GiB, leaving 1.65 GiB
free at 00:45 UTC after testing. Simulator runtimes, both devices' application
data, test artifacts and databases remain intact. Cache receipts are in
`.context/native-acceptance/disk-*-cleanup.json`; macOS swap is untouched.

On 6 October the owner authorized the merges and both new EAS builds, leaving
DigitalOcean for the morning. The merges and existing Render deployment are
complete. Both store builds finished from clean merged source `e75b1251` and
passed signed-artifact verification: iOS 0.8.0 (1205), Android 0.8.0 (1204).
#486 is complete. See [the build record](mobile-builds-2026-10-06.md) for exact
build IDs, hashes and verification scope. The later iOS submission finished, and
App Store Connect confirms 0.8.0 (1205) is `VALID` / `IN_BETA_TESTING`.
Android remains built but unsubmitted. Production sync is still disabled.
Android inherits the resource limits tested by native acceptance.

The staged gates in [`infra/powersync/README.md`](../infra/powersync/README.md)
and task #471 remain: authenticate/provision the host, measure shared-host
capacity, verify effective replication permissions in isolated staging, build/test
the reviewed service image, and configure the hosted service before enabling a
mobile cohort. Rehearse irreversible project-wide logical replication in a
separate Neon project. Store submission and hosted PowerSync activation are not
part of the overnight build request.

### Offline project numbers, task #485

A task's UUID is its permanent identity, generated before the local save. Its
project label, such as `LUC-123`, is assigned by the server at commit. Offline
creation and project moves leave `taskNumber` null, clear the old project's number
for every moved descendant, and show **Number after sync** in both native rows
and sheets. Inbox tasks have no project number. Returning to an earlier project
gets a fresh number; previous identifiers still resolve to the same UUID.

`1e1bab8d` replaces the indefinite allocation spinner and makes the iOS title's
native remount key include its project and complete label. `d37a6781` fixes a
separate server race: two REST moves to the same destination could overwrite an
already allocated number with null after reading stale state. The database now
owns the number and alias history under its row lock. The deterministic regression
failed before the fix. No additional database migration is needed for this fix.

Three real SQLite tests cover create/move chains, tree moves, restart, replay and
the actual pinned PowerSync core's checkpoint barrier. Synthetic protocol lines
exercise that barrier without claiming another hosted service run: intermediate
A/B numbers remain hidden behind a later C move, even after restart and upload
acknowledgment, until the post-upload checkpoint arrives. Two actual PostgreSQL
upload regressions cover A/B/C/Inbox move chains, historical links, retries,
published source fields, and concurrent two-account creates/subtree moves mixed
with REST writes. Twelve distinct tasks receive numbers 1 through 12; duplicate
delivery consumes none, and the next task receives 13.

### Implemented behavior

- `packages/shared/src/taskSync.ts` versions domain commands with stable IDs.
  Tasks, project/milestone creation, order and captured occurrence identities use
  existing authenticated handlers. An account-scoped receipt commits with each
  operation. Replaying a lost acknowledgment does not duplicate activity or
  overwrite the operation with another payload.
- Migration 0061 creates transactional, field-limited download projections whose
  audiences match actual API enumeration. One account bucket avoids per-task
  bucket limits. Private request ancestors, organization suspension, explicit
  memberships, Trash and public-link non-enumeration are verified through the
  real PowerSync 1.27.0 service. Assignee display contains no roster or email.
  Follow-up migrations guard permission refreshes against concurrent content and
  support-record writes. Use the migration journal through the latest migration.
- `TaskSyncProvider` owns one handle per API URL and Clerk account. It reads a
  durable local profile before mounting task consumers, seeds the canonical user
  query, and connects an account-bound, abortable sender. Clerk resource caching
  enables its documented offline bootstrap path. Lease tests protect rapid
  remounts, late opens and failed closes; runtime guards reject late old-account
  results. Ordinary sign-out retains that account's pending data. Explicit account
  deletion closes handles and removes only that account's database files.
- Task APIs and hooks read SQLite when enabled. SQL change subscriptions refresh
  scoped TanStack observers with `networkMode: always`; TanStack is not a second
  outbox or an optimistic task writer. Other domains retain server queries.
  Deep links and task sheets read their selected task locally, including project
  moves and revocation. Local commits drive UI success, and composer drafts stay
  open if persistence fails.
- Task edits and command metadata commit atomically. Subtrees move and trash
  together, independently deleted descendants retain their own batch, and Undo
  captures the intended batch/occurrence. Recurrence handles calendar anchors,
  timezones and long offline gaps with local-only derived occurrences promoted
  into the upload queue by a user action. Provisional occurrence aliases preserve
  Undo when the server assigns its canonical occurrence UUID.
- Permanent rejection saves content and command before the SDK queue advances.
  Retry uses a fresh operation ID, preserves newer queued intent and leaves the
  recovery visible until acknowledgment. Copy saves a new Inbox task; export
  shares the saved JSON; discard requires a deliberate user action. Temporary,
  authentication, timeout and unsupported-version failures retain pending work.
- Project/milestone reads and creation work locally. Updating or deleting those
  containers remains an online operation with explicit failure feedback. Task
  comments, collaboration, AI capture and other unmigrated domains still need
  their services; airplane mode does not make those domains local-first.

### Historical validation and build record

The following records earlier checkpoints and explains fixes and build provenance.
The current evidence and rollout gates above supersede earlier test totals and
forward-looking acceptance statements in this history.

The merged implementation passes 451 mobile unit tests, 37 real SQLite integration
tests, 388 API tests against disposable PostgreSQL, and a cross-package
SQLite-to-real-API lost-acknowledgment test. A subsequent account-switch regression
also passes: completion Undo captures its original runtime and account transitions
clear old toasts. iOS task text now waits for persistence acknowledgment and keeps
its draft after rejection. Changed-file lint and type checks pass; existing
SwiftUI/Android twin audit debt remains outside the new twinned recovery screen.
Both complete-app Hermes/Metro exports passed with the final account/editor fixes.
A subsequent real SQLite regression verifies that replay after archiving a
rejected retry, but before completing its queue transaction, reuses the existing
recovery. All seven recovery cases pass with that fix (`a58433d2`), followed by a
successful rerun of all 35 SQLite cases. The native acceptance bundles
have been refreshed from this source. Storage bootstrap failures now reveal the
retry screen instead of leaving it hidden behind the native splash.
A 1,100-series / 11,036-occurrence desktop sample takes five SQL statements to
refresh its clock. The native fixture now records query/clock timings, file size,
runtime versions and production source hashes separately from desktop measurements.

The real-service replication runner passes 12 scenarios including more than 1,100
tasks, external writers, privacy/parent moves while disconnected, role changes,
revocation across supporting tables and narrow assignee updates. The expanded
native fixture imports production schema/store/queries/connector and runs 26
checks through SQLite and an HTTP receipt fixture across process restarts. This
is distinct from actual signed-in Lucidity screen acceptance and from the real
PowerSync replication test. Do not substitute one proof for another.
A subsequent fixture extension (`32d5f4fe`) adds six checks that combine a dropped
HTTP acknowledgment, process restart and an additive task-schema upgrade. Its
desktop SQLite close/reopen run passes all 32 checks, and both Hermes exports pass.
All 32 checks now pass inside the full iOS Simulator app, using the unchanged
ARM64 native binary from `38f8054c` and a locally built fixture bundle. The source,
bundle and executable hashes plus six process-launch receipts are recorded in
`spikes/mobile-sync/results/native-ios-full-app/`. The 1,100-task sample queries
50 rows in 50.96 ms after reopening SQLite and refreshes the recurrence clock in
7.22 ms with five statements; OS caches are retained. This fixture remains
separate from signed-in screen acceptance and download-stream verification. This tests schema evolution with the
same SDK, not an SDK binary upgrade.

[Repository CI](https://github.com/opencore-x/lucidity/actions/runs/37364785120)
passed on `55867e26`, attempt 2: 23 build/test tasks, including 451 mobile tests,
the then-current 34 SQLite cases, 388 API tests and the real upload cross-check.
The final recovery fix is covered by the newer local 35-case run above.
[Container acceptance](https://github.com/opencore-x/lucidity/actions/runs/37370481034)
passed on `45511612` using an explicitly selected Ubuntu 22.04 fallback runner:
the built PowerSync 1.27 image passed all 12 replication assertions. Artifact
`11370575877` contains the build/test evidence. The image digest is
`sha256:6aa37c14ccb628d62370b98833e7d67ecef9c3f30264232cde178eca876f85e1`.
Its source-role assertion verifies ordinary SQL grants; replication credentials
remain trusted infrastructure and are not a hard boundary on WAL access. The
runbook now distinguishes generic PostgreSQL proof from Neon's role provisioning,
project-wide replication setting, and remaining billing/capacity review.

The previously installed simulator binaries predated the new native runtime. Full-app CI
builds unsigned arm64 iOS Simulator and ARM64 Android development artifacts with
embedded bundles and local sync enabled; manual Android builds can also include
x86_64. The first iOS preparation
run exposed Skia's requirement for both iOS and macOS packages; this is fixed.
The iOS production-module fixture passed all 26 checks in
[run 37364785187](https://github.com/opencore-x/lucidity/actions/runs/37364785187),
artifact `11368895914`, from merge checkout `20e0d515` associated with branch head
`55867e26`. Its iOS 26.5/Hermes sample of 1,100 tasks and 11,036 occurrences took
93.95 ms to query 50 rows after reopening SQLite, then 85.43/90.08 ms on the next
two queries. The clock refresh took 15.65 ms and five statements. The database,
WAL and shared-memory files totaled 13,158,232 bytes after close. OS caches were
retained; these are simulator observations, not full-app launch or phone battery
measurements. Exact runtime/source hashes and receipts are in
`spikes/mobile-sync/results/native-ios-powersync/ios/`.

The full Android build on `55867e26` exceeded its 90-minute limit and produced no
artifact. Its log reports Gradle metaspace exhaustion followed by lint-analysis
failures; the log ends without a normal failure summary. Several other jobs expired
without acquiring runners during GitHub's
[Actions incident](https://stspg.io/c11dc9nb1zdq); those jobs executed no tests.
The [full iOS build on an Intel host](https://github.com/opencore-x/lucidity/actions/runs/37367235649)
compiled and passed embedded-configuration/package verification on `10bffa76`,
targeting the arm64 Simulator. Its artifact upload then failed after five
`CreateArtifact` timeouts; no downloadable artifact exists. Compilation success
therefore does not yet supply a runnable local acceptance binary.

Commit `099486f5` adds a package-only recovery cache and a second artifact-upload
attempt. Its [replacement iOS run](https://github.com/opencore-x/lucidity/actions/runs/37373560854)
was refused before any steps because GitHub reported an account billing/spending
limit. Read-only billing checks found a zero paid-usage budget with usage blocking
enabled; they did not establish exhausted included minutes or a failed payment.
GitHub's 21:09 UTC incident update also reports licensing and billing-page issues,
so the refusal may be affected by the outage. The user was asked to check billing
or identify an existing build machine; a budget increase is not yet established
as necessary. No budget or payment setting was changed. The temporary CI refs
preserved the then-active Android build; the working/PR branch is unchanged.
An existing EAS account has verified free build allowance and no active build at
submission. The guarded `local-sync-acceptance` profile in `54911e20` targets only
the development app and isolated API, embeds a Release bundle, disables updates,
retains local Notes storage, and does not submit or increment a release version.
Its [iOS Simulator build](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/9b0e14b1-85f4-4a6b-90ad-e92a68559800)
was accepted, then canceled before provisioning to prioritize Android amid a long
displayed free iOS queue. Android had already entered its queue before that
cancellation, so no scheduling improvement was established. The public figures
are not per-build ETAs. A [replacement iOS submission on `38f8054c`](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/dbc71eea-ea7a-411f-8a7c-36df2442903c)
finished successfully at 22:23 UTC and its artifact was downloaded and installed.
Package inspection confirms ARM64, the development app ID, local API, enabled
sync, local Notes and disabled updates. The actual binary build number is `1`;
EAS metadata reports `2005`, so receipts retain both instead of treating dashboard
metadata as binary evidence. The clean source archive was inspected: backend keys,
local databases, account receipts and node_modules were excluded. The only
checkout change beyond the recorded commit supplies the existing public Clerk
key to that isolated profile; cloud development variables were empty.
Configuration guards, EAS schema validation, mobile types and changed-file lint
pass. Commit `38f8054c` raises Android's Gradle heap/metaspace limits, bounds workers
to two and defaults native acceptance to ARM64. Lint remains enabled. Its
[Android APK build](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/3f740564-a14c-44a2-b2bf-b1883ecd5a60)
started compiling at 22:18 UTC after validation of the actual merged EAS
configuration and quoted JVM arguments. Both builds use the existing free allowance; no payment,
cloud environment, store-submission or production setting was changed. Both workers ran concurrently; each free build has a 45-minute limit.
Android also finished successfully at 22:36 UTC. Its inspected APK is ARM64,
contains the native PowerSync/OP-SQLite libraries, uses the isolated API and local
Notes, and disables updates. Actual versionCode `2007` matches EAS metadata. Both
platform artifacts are now available; subsequent JavaScript changes build locally.
The push to `080b3494` triggered fresh repository and native-build CI, but GitHub
again refused jobs before steps with the same billing/spending annotation. No
tests executed in those runs. Preserve the earlier passing evidence and verify
the operational condition has changed before retrying. GitHub reported Actions
operational at 21:54 UTC; repository CI attempt 2 was nevertheless refused at
22:03 UTC with the same annotation and no steps. No billing settings changed.
The disposable Android
AVD configuration under local context uses the installed ARM64 system image and
a smaller fresh data partition; existing device data remains untouched.
Inspect current conclusions before
claiming full native acceptance. Local bundle replacement records native and
JavaScript source revisions separately and keeps the app's account data.
Default native fixture jobs now test PowerSync;
manual `include_watermelon` retains the completed comparison workflow.

The public Clerk publishable key is configured as
`MOBILE_SYNC_CLERK_PUBLISHABLE_KEY`. Backend credentials stay local. A normal Clerk
sign-in on the existing development simulator reached the isolated API, and a
separate native Clerk resource-cache probe retained that account on restart with
fetch forced offline. That probe uses an isolated entry point and is not the full
Lucidity task UI or a device airplane-mode test.

The actual acceptance API is on `127.0.0.1:58081`, PowerSync on `127.0.0.1:58080`,
using disposable `lucidity_native_acceptance` and separate storage databases.
Port 3001 belongs to another workspace and must not be stopped. Protected local
launch scripts, health checks, seed receipts and screenshots live under
`.context/native-acceptance/`. Nine seeded tasks include an unopened project,
recurrence and parent/subtask data. Normal Clerk auth is required. Only the test
account's local database handle was set to skip unrelated onboarding; no
production account data was changed. Preserve its development app's keychain
when installing the new binary.

The test API captures only its normal successful account-scoped sync-credential
response into protected local files for an independent SDK observer. Clerk bearer
credentials are not logged or extracted. The user supplied two existing accounts
for the native switch test; exact-email lookups verified distinct, verified Clerk
identities without creating remote accounts. Their mapping stays in protected
local context. Synthetic isolation and account-transition regressions already
pass. The full native switch will warm both accounts, retain an A edit while task
services are unavailable, switch to B through normal Clerk auth in the same app
process, reconnect B, then return to A and verify its pending work drains only as A.
For the additional in-flight switch, protected context now includes an optional
upload-acknowledgment gate for one explicitly armed A fixture task. It observes
the normal authenticated route and committed account-scoped receipt before
holding its response, then records same-operation retries after release. Four
control checks and a real Node HTTP abort/release check pass. The latter verifies
the same server serves a subsequent request without an unhandled stream error.
The API-only restart loaded the gate at 22:16 UTC; health checks and fixture counts
were unchanged, and the gate remains disabled. It is test instrumentation, not
production behavior or completed native proof.

The signed-in full iOS app reached the real sync checkpoint, but screen acceptance
caught a download-rule defect: nullable JSON fields arrived as the text `"null"`,
causing project UUID parsing to fail and task filters to hide rows. `bb7ee71f`
enables the pinned service's `fixed_json_extract` flag and adds a real SQLite query
regression. All 36 SQLite checks pass. `3eea44a8` strengthens the real-service suite
to compare downloaded scalar values against source projections; all 14 assertion
groups pass, and disabling the flag makes the regression fail. Reloading only the
local service reprocessed the rules without changing domain data. Fresh observers
for both normally authenticated accounts then passed exact authorized projection
equality: A has 10 tasks/3 projects/46 occurrences; B has only its private task.

The iOS UI now shows correct Recent and project lists. With both local task services
stopped, it opened a previously unopened project, displayed its three tasks, and
created, edited, completed and reopened a new task. Trash/Undo persisted the restore
but exposed a native swipe presentation issue: the count returns to four while the
restored row remains hidden. `bafa2a8b` removes SwiftUI's independent destructive-row
hiding, retaining the red Delete action. The corrected local bundle passes immediate
Undo for both active and completed rows. Account A then retained 14 queued changes
through normal sign-out and sign-in to B in the same app process. B reconnected with
only its private task; no A operation reached the server. Returning to A accepted
13 operations and archived the revoked shared edit. The recovery screen passed
explicit retry feedback, native JSON export, Inbox copy, cancel, and confirmed
discard. A second switch held a real committed upload acknowledgment: B remained
isolated, and A's return retried the same operation without a second server receipt.
Independent SDK clients strictly matched authorized source projections throughout.
The sanitized full UI receipt is
`spikes/mobile-sync/results/native-ios-full-ui/result.json` (`571027dd`).
Offline recurring completion and Undo also target the same captured occurrence;
reconnect produced two receipts and restored that occurrence to pending. A final
independent download matched all 12 tasks/3 projects/46 occurrences. The normal
`be563a69` bundle then passed a clean launch with retained data and no queued work
or recoveries. iOS task-service outage does not establish
airplane mode or Clerk-offline startup. Android full UI acceptance is now running in its separate emulator window.

The native executable remains `38f8054c`; the full UI bundle is `bafa2a8b`. A local
export initially picked up this checkout's `mac-mini.local:3001` dotenv value despite
its shell API setting. It was stopped before test writes; local pending work remained
in its separate database. The corrected context exporter now verifies the actual
emitted API function as well as the native config, enables the acceptance guard,
and leaves user environment files untouched. Temporary sign-in helpers are removed
in the final production bundle, whose source is `be563a69`. Commit `531e6cd5` also
adds a real `SQLITE_FULL` regression using a capped disposable database: failed
creation leaves no partial task or queue entry, and retry after capacity is restored
persists exactly once across reopening. All 37 SQLite cases pass in 7.8 seconds.

Canonical commands use repository pnpm 10.28.1:

```sh
TEST_DATABASE_URL=postgresql://sync_pilot@127.0.0.1:55085/lucidity_sync_test \
  pnpm --filter @lucidity/api test
pnpm --filter @lucidity/mobile test
TEST_DATABASE_URL=postgresql://sync_pilot@127.0.0.1:55085/lucidity_sync_test \
  pnpm --filter @lucidity/mobile exec tsx --test --test-force-exit \
  ../../spikes/mobile-sync/powersync/task-api.test.mts
pnpm --filter @lucidity/api --filter @lucidity/mobile check-types
```

API tests and the cross-package upload test share a disposable database; run them
sequentially. The local PG16 cluster is `.context/sync-pilot/postgres`, port 55085,
with logical WAL. Old completed pilot replication slots were dropped to release
retained WAL; active acceptance slots are managed by their dedicated test runner.
Do not start this cluster without logical WAL while slots remain. Preserve mobile
app data and pending queues when reclaiming build caches.

See [infra/powersync/README.md](../infra/powersync/README.md) for local replication,
service setup, capacity limits, Neon compute implications, monitoring and rollback.
Background upload while the OS has terminated Lucidity is not guaranteed; saved
work syncs when the app can run and its connection/authentication are available.
This implementation has no scheduled background sync worker. PowerSync describes
that extra integration and its OS scheduling limits in its
[Expo background-task example](https://powersync.com/blog/keep-background-apps-fresh-with-expo-background-tasks-and-powersync).
Simulator measurements cannot establish physical-device battery use.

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
