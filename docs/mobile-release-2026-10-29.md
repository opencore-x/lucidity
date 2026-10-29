# Release refresh, 29 October 2026

## Current checkpoint

The existing `feat/daemon-update-acceptance` checkout was fast-forwarded to
`0babc2468fad69a8fc4db45c2f8f97ff6e34d10a`. Three local follow-up commits fix
lazy task-client loading (`3505932f`), generated route typing (`1de1e60c`), and
the scoped-memory package smoke test (`9e3cc164`). Nothing was pushed.

Mobile release branch `release/mobile-0.16.0` is at `f66eaa5f`, in
`/private/tmp/lucidity-mobile-0.16.0`. Its only additional source change is the
marketing version bump. Signing setup now passes for all four iOS targets. The
new Live Activity extension uses provisioning profile `378JKG57DX` and the
existing distribution certificate. A local iOS build is running; Android follows
after iOS completes and its scratch space is released. Neither artifact has been
built or submitted yet. EAS Free cloud quota is exhausted (30/30, including 15/15
for each platform) until 1 November. Local builds avoid that quota.

The first iOS attempt allocated build number 1215 but produced no artifact.
The Apple login and agreement blockers are resolved: the user completed fresh
password/2FA login and accepted the updated Program License Agreement. Keep
`EXPO_NO_KEYCHAIN=1` to avoid the earlier saved-password failure. Signing setup
also requires `EXPO_NO_CAPABILITY_SYNC=1`: EAS otherwise tries to disable the
existing Sign in with Apple capability and Apple rejects that change. The
existing capabilities were preserved; no new distribution certificate was made.

## API: deployed and verified

Production now runs `0babc2468fad69a8fc4db45c2f8f97ff6e34d10a`. A clean,
frozen Linux AMD64 build passed 534 API tests and 17 deployment tests. The
packaged unprivileged runtime passed authenticated and unauthenticated smoke
checks before deployment. GitHub Actions could not start because account billing
or spending limits blocked execution, so the repository deployment scripts were
run manually against the existing DigitalOcean host.

Migrations `0082_task_permanent_deletion` and `0083_coding_live_activities`
were applied. Their hashes and schema objects were verified, and existing
migration records were preserved. The PostgreSQL 17 custom-format backup is
`/opt/apps/lucidity-api/backups/pre-20261029-0babc246-pg17.dump`.
Production environment checksum is unchanged. Authenticated API routes, sync
keys, unauthenticated rejection and daemon relay presence passed after deployment;
colocated services remain healthy. The temporary SSH access rule was removed.

Live Activities remain disabled: production APNs credentials are absent. A
successful deployment does not establish native or physical-device acceptance.

## Local validation and remaining work

All eight shared/API/daemon build targets passed. Mobile unit tests passed 608;
45 of 46 SQLite tests initially passed and the remaining test passed after the
lazy-import fix. Mobile types pass; lint has no errors and 109 warnings.
Expo Doctor passed 18/21, retaining the local EAS CLI, direct config-plugins and package-version
findings; dependencies were not upgraded as part of this rebuild.
The full daemon suite had timing/bootstrap failures; all 60 tests in the affected
files passed sequentially with the real npm executable. Runtime tests passed 261,
MCP tests passed 31. Ordinary npm package verification passed CLI, native SQLite,
speech, provider binaries and both MCP entry points (49 tools).

The rebuilt ordinary daemon/MCP package is
`dist/npm/opencorelabs-lucidity-0.9.6.tgz`. It is installed at
`~/.lucidity/installations/0.9.6-9e3cc164/`, and the daemon has run from it since
14:07 UTC (verified PID 79709). The CLI/import check passed, and Claude/Codex MCP
settings now point at the retained package, preserving all other settings. A
fresh configured MCP process exposed 48 tools and passed an authenticated task
read (the isolated package verifier exposes 49 with its fixture configuration).
Existing clients may need to reconnect. The idle-gated daemon/Metro refresh
completed under `~/.lucidity/release-maintenance/refresh-20261029/`:
`receipt.json` reports `verified` and `mobile-receipt.json` reports
`metro_verified`. Live health, authenticated API, relay presence and Metro source
were rechecked at 14:41 UTC. The retained Metro source
is `~/.lucidity/releases/refresh-20261029/source` at `9e3cc164`; dependencies
were copied using APFS clones and its hosted API configuration was verified.
The helper did not launch a physical device. No npm package was published and no
managed-update enrollment was performed.

Disk cleanup removed disposable Gradle/npm/CocoaPods caches, recovering about
7.6 GiB; the later disposable-container cleanup brought free space to about
17 GiB before retaining dependencies. Existing iPad data was preserved. The API
build and test database containers created for this release have been removed.
Do not prune unrelated containers, volumes, installations or release artifacts.

Private evidence and logs are in `.context/release-2026-10-29/`. The exact API
archive is under its `api-output/` directory. The planned local EAS iOS scratch
path is `/private/tmp/lucidity-eas-ios-0.16.0`. Build logs may contain signing material and
must not be committed or attached. Retain successful signed artifacts before
removing temporary native build directories. Do not launch the physical phone
or submit builds to either store as part of this checkpoint alone.
