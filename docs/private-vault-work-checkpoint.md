# Private vault implementation checkpoint

19 September 2026. Ankit approved the Apple-first privacy tradeoff and implementation
of Notes content search (#452), followed by private Journal (#450). Work is on
`feat/icloud-notes-workspace` / [draft PR #347](https://github.com/opencore-x/lucidity/pull/347), based on `c89a61a`.

**Implementation is present; production rollout and personal migration have not
happened.** #448 remains completed on the owner's confirmation. Never reopen it
from old acceptance notes. Use the live task service before changing task status.

Read [the implemented architecture and rollout order](journal-vault-architecture.md).
It supersedes the earlier feasibility review. No real Journal contents were read,
moved or deleted; the actual iCloud vault and signed beta artifacts are untouched.

## Implemented

- Notes browser/drawer content search, highlighted excerpts and revision-aware
  passage navigation; literal substring matching includes punctuation and Unicode.
- Per-device SQLite index outside cloud storage; incremental file reconciliation,
  bounded/fair cloud hydration, account isolation and private Journal exclusion.
- Canonical Journal captures, corrections, conflicts, deletion markers, private
  observations/suggestions/decisions, owner/account-bound recovery and index rebuild.
- Existing Journal timeline/correction/Review screens use private files after
  activation. Failed saves retain words and offer retry; no hosted capture fallback.
- Verified resumable export/import, old-writer freeze, activation/file receipts,
  idempotent task publication and separately confirmed hosted-original removal.
- Native scoped file methods, Node folder adapter, daemon extraction/context and
  MCP local search/read routing. AI relay limitations remain explicit.
- SQL migration 0041 and matching Drizzle snapshot. Rollout flag off by default.

## Validation receipts

All tests use synthetic data and isolated directories/database, not personal files.

- Shared: 12 Journal integrity/migration/decision tests and 4 real SQLite tests.
- Mobile: 21 Notes controller/backend/Markdown/tree tests, including body-only
  search, account races, stale-result removal and fair stalled-download rotation.
- Node files: 9 tests including existing Notes behavior, Journal index rebuild,
  namespace isolation and symlink rejection. A 1,000-capture synthetic history
  cold-rebuilt in 375ms; warm search with filesystem reconciliation took 21ms.
  These are one local-machine measurement and exclude iCloud download time.
- Daemon: 3 extraction/context tests pass. Private sentinel input reaches only
  the selected AI executor; hosted calls contain routing/catalogue reads.
- MCP: private search/read sentinel test passes; no hosted-content fallback when
  the folder is missing or migration is incomplete.
- Real PostgreSQL: migration, 101-capture pagination, freeze races, concurrent
  task publication, confirmed server-copy removal and private FK cascades tested
  in `lucidity_journal_test` on localhost 55450. Latest results:
  `/private/tmp/lucidity-private-journal-api-tests-final.log`.
- Native: 31 file-safety checks pass; full simulator native build with SQLite and
  scoped Journal methods compiled and installed successfully.
- Notes: all 6 UI scenarios passed in
  `/private/tmp/lucidity-private-search-ui-full.xcresult`, including body excerpt
  and passage navigation. Synthetic screenshots inspected.
- Journal: migration, capture, correction and disk-failure retry passed in
  `/private/tmp/lucidity-private-journal-ui-4.xcresult`. Timeline/correction screens
  inspected. The unsigned simulator fixture substitutes SecureStore metadata only;
  real file storage, SQLite, core and production screens/hooks are exercised.
- A later combined UI run hit disk exhaustion; its incomplete result is not a
  passing receipt. Recovery rerun is
  `/private/tmp/lucidity-private-vault-ui-recovered.xcresult`: all 7 scenarios
  passed in 163.9 seconds. Screenshots were inspected.
- Shared/Notes/DB/runtime/MCP builds and mobile/API/daemon types passed; final
  formatted-source checks also passed. Targeted lint has 0 errors and 10
  animation/ref/effect warnings; the new correction-ref warning was fixed.
- Local `npm run pack:npm` passed: 1,237 files, 2,395,554-byte tarball in
  `dist/npm/`; no npm publication or global install occurred. Runtime protocol
  pin checks also passed.
- Expo Crypto was already installed transitively and in the native app. It is
  now a direct dependency pinned to that tested version; frozen offline lockfile
  validation passed. No package-wide upgrade or install scripts were run.

The new native boundary is `6-icloud-journal-quick-capture` for iCloud iOS builds; ordinary iOS builds
retain `4-quick-capture`, and Android retains `3`. Both config branches were evaluated. This prevents new OTA
bundles reaching old Notes-only native clients. The synthetic native build
validated the methods before this metadata-only runtime bump.

Screenshots: [Notes search](assets/private-vault/notes-content-search.png),
[Journal correction](assets/private-vault/journal-correction.png),
[failed-save retry](assets/private-vault/journal-retry.png). All content is synthetic.

## GitHub checks

PR #347 conflict resolution incorporates main through `dee97e34` (PR #348).
Keep the already deployed `0040_native_quick_capture` migration and its snapshot
unchanged; Journal is now `0041_private_journal`, with a generated combined
snapshot chained after main's 0040. Its hand-authored SQL is byte-for-byte unchanged.
The combined iCloud iOS runtime is `6-icloud-journal-quick-capture`; ordinary iOS
remains `4-quick-capture`, and Android remains `3`.

Merge validation passed: shared/database builds, API/mobile type checks, 14 real
PostgreSQL Journal/Quick Capture tests on a fresh `lucidity_pr347_merge_test`
database, 8 registration/iCloud configuration tests, both runtime config branches
and Drizzle snapshot validation. Test log:
`/private/tmp/lucidity-pr347-merge-tests.log`. Resolution worktree:
`/private/tmp/lucidity-pr347-conflicts`; the original dirty workspace was preserved.

Implementation commit `7f91dc0` was pushed to draft PR #347. GitHub CI run
`35389760849` and npm-package run `35389760672` could not start any steps.
Both check annotations report failed account payments or a spending-limit
restriction. This is an external Actions billing blocker; do not change billing
or claim remote CI passed. The local verification receipts above remain valid.

## Remaining delivery gates

- #452 implementation is complete. #450 stays open through rollout and
  physical-device acceptance. The PR remains a draft until those gates pass.
- Apply 0041, deploy/drain old API workers, deliver compatible native/daemon/MCP
  clients, then enable `PRIVATE_JOURNAL_MIGRATION_ENABLED=1`. Do not silently run
  a production migration or merge main to trigger EAS.
- Physical iPhone/Mac Journal propagation and uploaded-file uninstall/reinstall
  remain unverified. Test those with synthetic captures before personal migration.
- Android private-vault access, PDF/OCR/semantic search, human-friendly daily
  Journal exports, external internal-record repair UI and stronger AI transport
  privacy remain outside this delivery. An interrupted Add to Tasks retains its
  chosen payload for retry; permanently invalid targets may need reconciliation.

## Workspace and processes

Preserve unrelated `.pnpm-store/`, `AGENTS.md`, `apps/desktop/release/`,
`docs/board-gallery-research.md` and parallel-agent Deck/release/handoff edits.
Do not `git add -A`. Earlier recovery stash:
`07cd61ec81f04ae89f20aa3acdd91d17c666d80f`.

Synthetic Metro 8093/8094 and the isolated test database were stopped after
validation. iCloud Metro 8081 was restored and its status endpoint responds.
API 3001 already belongs to the separate `lucidity-native-quick-capture` worktree
(PID 61418); its root health endpoint responds. Left it intact and stopped our
redundant watcher. It may not include the new Journal routes: run a compatible
API during Journal device validation. Metro log:
`/private/tmp/lucidity-private-vault-dev-metro.log`. Simulator:
`66A5B99A-10F3-4D56-9705-C7E9E7CF99B5` (iPhone 17 Pro Max).
UI test project `/private/tmp/lucidity-vault-ui-tests/VaultUITests.xcodeproj`.
Isolated PostgreSQL16 cluster `/private/tmp/lucidity-private-journal-postgres`,
localhost55450, database `lucidity_journal_test`; never substitute the real .env DB.
The test database is stopped; start it with
`pg_ctl -D /private/tmp/lucidity-private-journal-postgres -l /private/tmp/lucidity-private-journal-postgres.log -o '-p 55450 -h 127.0.0.1 -k /private/tmp' start`
before rerunning integration tests. Use a fresh database when validating the full
migration sequence; `lucidity_journal_test` predates the 0040/0041 renumbering.

Disk fell below 400MB twice. Removed our 2GB temporary simulator Products after
installation, plus 3.6GB of inactive Xcode compiler intermediates/module cache.
Signed release artifacts, personal files, simulator app/data and dependency stores
were preserved. Subsequent available space recovered to about 10GiB (volatile).

## Separate release task

Earlier Android 0.2.5(1190) Play internal upload is complete. The previous iOS
0.2.5(1189) upload remains incomplete, with a separate unresolved GitHub-staging
approval rejection. This implementation approval does not authorize that new
artifact destination. See `docs/local-mobile-release-2026-09-18.md`; preserve
`~/.lucidity/releases/0.2.5-notes-local-2026-09-18/`. No EAS build or main merge.
