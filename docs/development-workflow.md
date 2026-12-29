# Development, promotion and release

`dev` is the integration/default branch. `main` is the production release branch.
Start feature branches and worktrees from current `origin/dev`, and explicitly
open feature PRs with `gh pr create --base dev`. Existing worktrees must fetch and
merge `origin/dev` before opening a new PR; do not reset or rewrite someone else's
work. Review every commit, retain focused commits and use real merges or rebase
merges, never squash. An authorized feature merge goes into `dev`, not `main`.

## Local builds and worker PRs

Worker PRs target `dev` and omit AI attribution. Rebase-merge reviewed worker
PRs and keep any branch that another PR depends on. Get owner approval before
promoting to `main`, deploying the API, reloading the daemon or starting a mobile
build. Update release tickets from the checklist after the owner confirms release.

For heavy local work such as dependency installs, native builds, packaging and
cross-package tests, check the owner's MacBook Pro first with a short SSH probe
(`ssh -o ConnectTimeout=5 <host> true`). Use the connection details in the private
handoff. Run compatible jobs there when reachable. Reserve Apple Silicon,
simulator and release packaging work for the Mac mini. Run one heavy job at a
time on the mini and stop below 10 GB free.

Run long remote jobs detached with a log. Poll over short SSH connections,
retry for about five minutes after a network drop and use rsync to resume copies.

## Compatibility fallbacks

Before adding or extending a temporary path for an older client, daemon, relay,
schema or stored format, the PR author must create or update a Lucidity project
task titled `Fallback cleanup for <feature>`. Include the affected code and PR,
the older versions it serves, the exact removal condition, and how to test the
oldest supported upgrade and rollback paths. Permanent provider failover and
ordinary error recovery are outside this rule.

Every PR must include one standalone line in its description. For example,
`Fallback cleanup: LUCI-615` identifies the legacy Default models screen.
Separate multiple IDs with commas. Use `Fallback cleanup: none` only when no
ticket applies. CI checks the format. Before merging, the reviewer must compare
the diff with the declaration, open each ticket and verify the removal condition.
A missing ticket blocks the merge even if CI passes.

For each release or hotfix, the release owner must also review all open
`Fallback cleanup for` tasks in the Lucidity project, including earlier batches.
List all reviewed IDs on the same line. Record the candidate and remaining
blocker or cleanup PR on each task. Close it only after removal merges and
verification passes. Prerelease checks the live PR description. Re-run the
failed plan after editing it. Promotion checks the declaration again.

## Local feature checks and release batches

- While the repository is private, PRs into `dev` run the advisory Linux job
  **Dev type checks**, which runs
  `turbo run check-types lint` for the shared, daemon and desktop packages (none
  of the three defines `lint` yet, so today that is type checks). It skips PRs
  that only touch mobile, the API, the database, docs or infra, restores turbo's
  cache between runs and never uses a Mac runner. Pushes to `dev` run nothing.
  Run the relevant lint, types, tests and UI checks locally before merging, and
  record the results in the PR. The CI and native workflows remain manually
  runnable for diagnostics. This defers clean-runner native and cross-platform
  feedback until promotion, so `dev` can contain regressions that block a release
  batch. CI cannot guarantee that every issue is caught; review and native UI
  checks still matter.
- Once the repository is public, **Public PR checks** runs the scoped Linux
  package checks and desktop type checks and tests on standard hosted Windows
  and macOS runners. Configure branch protection after verifying a fork PR.
  Signing, publishing and deployment use their trusted release workflows.
- The `Prerelease` workflow runs on PRs targeting `main`. It has no path filter
  that could leave a required aggregate waiting forever. Draft candidates cannot
  receive approval. Mark a small, frozen batch ready to run the expensive checks.
- The tested source is GitHub's candidate merge with the current `main` base.
  The workflow selects API packaging, PowerSync, mobile sync pilot, watch and
  desktop packaging jobs as applicable. Desktop acceptance
  builds and launches packages on macOS and Windows. Shared/tooling changes and
  missing diffs select everything. The Code keyboard regression (`code-keyboard.yml`) is not part of the gate. Run it by hand
  with `workflow_dispatch` about once a month, and after changing keyboard or composer code.
  The full package checks run with PostgreSQL where needed.
- The `Prerelease approval` aggregate requires every applicable job to succeed.
  A skipped, failed, cancelled or missing required job cannot produce a receipt.
  The receipt binds the run attempt, PR head/base and exact Git tree.
- API packaging and native/integration workflows remain manually runnable on a
  feature branch for early investigation. These diagnostic runs do not authorize
  promotion or publication. Full mobile compilation and npm publication remain
  explicitly dispatched workflows.

Keep a ready promotion PR frozen. If other work must continue on `dev`, create a
release branch for the frozen batch and target `main`. New head commits, a changed
base or a release-version/config change require a new candidate run. Never
substitute old feature-PR results. Retarget any pre-existing feature PRs from
`main` to `dev` and confirm their diff before merging.

## Mac runner policy

`public-checks.yml` uses standard GitHub-hosted macOS for credential-free PR
checks once the repository is public. Existing Mac packaging and native
acceptance jobs target `[self-hosted, macOS, ARM64, lucidity-mac-mini]` and
require a private repository. A public PR check cannot satisfy a required
native release gate. `.github/runner-policy.test.mjs` checks these boundaries.

The self-hosted labels identify the required local runner.
Registering a runner is a separate setup operation. Until a matching runner is
online, Mac jobs wait and cannot satisfy the release gate. Use a dedicated build
account and checkout on the Mac mini; do not attach an unattended runner to the
interactive development account with its personal credentials. Reusable Mac
jobs reject fork PRs. Review same-repository code before sending it to the runner.
GitHub documents [self-hosted runner routing and queueing](https://docs.github.com/en/actions/reference/runners/self-hosted-runners).

For local diagnostics, run the existing recipes on the Mac mini:

- Desktop: `pnpm --filter @lucidity/shared build`, then
  `pnpm --filter @lucidity/desktop check-types`, `test` and `package`.
  `.github/workflows/desktop-package.yml` also contains the packaged-launch and
  OS credential-encryption checks.
- Watch: `swift test --package-path apps/mobile/watch` and
  `swift test --package-path apps/mobile/modules/quick-capture`, followed by the
  watch simulator typecheck in `.github/workflows/watch-capture.yml`.
- iOS keyboard (manual, monthly), sync pilot and full app: use their workflow build/simulator
  commands in a disposable checkout; they generate native projects and fixtures. The keyboard
  run boots a simulator, so it needs an installed iOS runtime and about 10 GB free.
- npm: follow [the local package recipe](../npm/README.md#building-a-release),
  including the Apple Silicon speech helper for publication.

These commands do not publish or replace exact-candidate prerelease evidence.
For interactive macOS testing, close the existing desktop normally so it saves
drafts, then launch the built bundle through LaunchServices:
`open -a "apps/desktop/release/<release-id>/Lucidity Code.app"`.
Do not leave the user's desktop running as a detached child of the coding daemon.
On 12 November, the same minimal Electron window produced about 10–12 frame
callbacks/second when directly spawned from the agent, versus 100 when opened
through LaunchServices on the Mac mini's 100 Hz display. The packaged workbench
also reached 100 after relaunching this way. Disabling blur, transparency or the
graphics backend did not resolve the directly spawned case. Direct launch smoke
tests still check functionality, but do not establish interactive frame pacing.

Keep required checks and receipts intact; offline runners or exhausted Actions
credits must block promotion rather than turn required Mac checks into skips.
Existing remote branches keep their old workflows until this change reaches
those refs. Do not dispatch or rerun an older revision with hosted Mac labels.

Before making the repository public, disable Actions while applying the cutover,
remove the Mac mini's repository registration, and verify that no repository or
organization self-hosted runners are available to this repository. Move signing,
publishing and deploy credentials to trusted release jobs. Check that a public
fork PR runs only on hosted infrastructure with read-only permissions before
using public CI for promotion. The private-repository job conditions provide
an additional check for current workflows. The repository's runner access
settings enforce the boundary across older refs and workflow changes.

The mobile beta workflow reads `MOBILE_BETA_EXPO_TOKEN` from the `mobile-beta`
GitHub environment restricted to `main`. Once `main` has this workflow, run
`gh workflow run mobile-beta.yml --ref main -f verify_credentials_only=true`
and confirm it can read the Expo project. After it passes, remove the legacy
`EXPO_TOKEN` copies from the repository and the `mobile-beta` environment.
Keep the API deployment credentials in `production-api`, which also restricts
deployment to `main`.

## Promotion commands for humans and AI agents

After permission to publish/merge, first merge the reviewed feature PRs into
`dev`, then create the batch PR:

```sh
git fetch origin main dev
gh pr create --base main --head dev --title 'Promote verified development batch' --body-file /path/to/reviewed-description.md
# Review commits and diff; wait for Prerelease approval and inspect native evidence.
node scripts/prerelease/promote.mjs PR_NUMBER
```

The promotion command verifies the live base/head and merge tree, obtains a
passing receipt from GitHub, and uses a real merge commit with a head-SHA guard.
It verifies the resulting main tree too. Use this command instead of raw
`gh pr merge` for a main promotion. A real merge keeps `dev` history connected;
after promotion, integrate `main` back into `dev` through a reviewed sync PR
(or fast-forward when possible) before the next batch. This also carries release
version changes back to development. Do not delete `dev` after promotion.

CI selector changes run the scope, runner and receipt guard tests unconditionally, including documentation-only PRs. The selectors and their tests, plus `ci.yml`, do not by themselves require product rebuilds. Database source and migrations require API/migration and replication checks; native checks are selected when native or shared runtime files also change. Public website assets, the marketing/public-information renderers and their browser harness require API checks without replication. A workflow file selects only the Prerelease job that calls it (`PRERELEASE_WORKFLOWS` in `.github/prerelease-policy.mjs`, checked against `prerelease.yml` by a test), and a workflow that Prerelease never calls, such as `mobile-beta.yml` or `api-deploy.yml`, selects no native job. Source under `packages/*/src/` selects the jobs of the apps that depend on that package, so a runtime or MCP change builds the desktop package without the mobile emulator runs. Unknown tooling, package manifests and configs, database manifests, lockfiles and composite actions retain the full conservative selection.

For a hotfix, branch from current `main`, target `main` and run the same prerelease
gate. Promote with the command above, then merge the hotfix back into `dev`.

The verifier searches the most recent 30 successful prerelease runs. Set
`PRERELEASE_RUN_ID` to an exact older run when necessary; it is still validated,
and expired/missing artifacts are rejected. Rerun `Prerelease` on `main` for a
release retry needing fresh evidence. A standalone native or package run is not
enough. Manual prerelease dispatches on other branches fail.

## Release enforcement and current infrastructure limits

Configure GitHub branch protection for `main` to require **Prerelease approval**
and an up-to-date base. Do not require **Dev type checks** or the removed
**Feature checks** on `dev`; the first is advisory and feature validation is
local. On 30 October 2026,
the private organization repository's branch-protection/ruleset APIs returned
403 because the current plan does not support them. GitHub Team/Enterprise or
equivalent server-side enforcement is still needed. No plan purchase is implied.

Until that is resolved, the supported promotion command is a procedural guard;
GitHub's UI/API can still bypass it. It cannot make a base check and GitHub merge
atomic. The post-merge tree check detects a concurrent base change, and release
tools independently refuse an unapproved tree. Never describe optional green
checks as repository-enforced protection.

GitHub Actions billing was also blocked on 30 October. Billing failures, queued
jobs and skipped dependents are not passing prerelease evidence. Do not bypass
the gate for a release. Feature changes use documented local checks; main
promotion and release wait for the new candidate's actual passing receipt.

## API, native mobile and OTA releases

The hosted relay checks every room message against its own copy of
`@lucidity/shared`. A command it does not know is rejected with "This action is not
supported by the connected relay", and a field added to a command it does know can be
dropped without any error. The API only deploys from `main`, so ship the API release
that accepts a new command before, or in the same promotion as, the desktop or mobile
feature that sends it. A feature merged into `dev` does not work against the hosted
relay until the next promotion.

To make that visible, a PR that changes a schema the relay validates (the shared files
that `apps/api/src/room` imports, and the files those import) needs a line in its
description: `API release: needed` or `API release: not needed`. On PRs into `dev`
the advisory **API release note** job warns when the line is missing. **Prerelease**
reads the promotion PR's description the same way and fails its plan job without the
line, and the job summary lists the files and schema names that changed since `main`,
so the description can say what the API deploy must carry. After editing the
description, re-run the failed job; it reads the live text.

Relevant `main` pushes deploy the API only after a passing receipt for that exact
tree. Deployment downloads the Linux archive from that prerelease run instead of
building it again. Its directory and `SOURCE_REVISION` retain the tested candidate
merge SHA; the receipt connects it to the final main tree. Migration, checksums,
SSH verification and health checks remain mandatory. `api-deploy.yml` with
`deploy=false` checks approval only; use `api-package.yml` for diagnostic packaging.
API archives last 7 days; receipts/native evidence last 30 days. Reverify if a
needed archive expires. See [API deployment](api-deployment.md).

The hosted relay validates every room command against its own copy of
`@lucidity/shared`. It rejects a command it does not know and silently drops a
field it does not know. So the API release that accepts a new command or field
ships before, or in the same promotion as, the desktop or mobile feature that
sends it. The relay lists what it accepts in its presence frames (`relay`, built
from the same schemas), and an app gates a feature on that with
`relayKeepsProviderAction` or `relayHandlesTokens`. A relay too old to send the
list leaves the answer unknown; the app then tries the action and treats a
rejection as the answer.

Supported mobile commands (`release:beta`, `android:release:internal`, local
`ios:testflight`/`android:release`, and `update:beta`/`update:production`) require a
clean checkout of current `main` and a successful prerelease receipt. Bump version/config before the candidate run. A main commit with
only API/docs checks cannot authorize a mobile release; run full `Prerelease`
manually on that main commit if needed.

OTA publication additionally generates each platform's native fingerprint using
its release profile and requires a matching finished EAS store build with a
runtime. Both platforms are checked before the first upload. Missing fingerprint
metadata, incompatible native inputs or unavailable EAS/GitHub evidence block
publication. Build/distribute a compatible binary first; do not weaken the check
to force an OTA. See [OTA releases](mobile-ota-updates.md).

Authenticate `gh` for local release commands. GitHub jobs use their read-only
`GH_TOKEN` with `actions:read`; EAS authentication remains separate. Raw EAS CLI,
the EAS website and direct host deployment are credential-owner escape hatches,
not supported substitutes for the guarded release commands. Do not use them to
bypass missing approval. Restrict release credentials and configure server-side
protection to enforce this beyond the repository's supported entry points.

Rollback is a separate authorized recovery operation. Restore a known-good API
release using the host runbook; code rollback does not undo database migrations.
For an OTA, roll back the affected channel/runtime to known-good content or its
embedded bundle and verify delivery. Subsequent fixes follow the same candidate
gate. Do not manufacture a new approval for old or changed source.

## Ongoing optimization and acceptance

Keep Lucidity task **#549** (project `019c3705-bee7-7d39-aed8-18bfd0344ae1`)
open for further agents. Read its live fields/comments before changing it. Record
actual run URLs, source commits, runner duration/cost when available, coverage
retained and unresolved findings. Do not present configured timeouts as measured
savings. No hosted success or cost reduction is established until jobs execute.

Remaining acceptance includes the first successful fresh-runner native matrix,
an intentionally failing native run that blocks the real promotion/release
path, and resolution of billing and server-side branch protection. Unit tests
exercise failed/skipped native results and stale receipts locally; they do not
replace that hosted exercise. Inspect retained xcresults/screenshots too.

General verification installs the selected workspace dependency closures plus root
Turbo tooling, using the frozen lockfile. It no longer installs every application
for an API-only change. During prerelease, the required API packaging job owns API
build/type validation, optional lint, the full API suite and migration/archive
checks. General verification omits that duplicate API work and skips its worker
entirely when only the API is selected. Standalone/manual CI still runs API checks;
mixed API/mobile changes retain their cross-package database test. API packaging
failure, cancellation or skipping still blocks approval even when general
verification has no package work.

Changes limited to npm/package.json version, description, homepage and keywords
are classified from both committed manifests at the same merge base as the path
diff. They run the unconditional CI/release guards without product builds. Missing
history, malformed/added/deleted manifests, other fields and mixed runtime changes
keep the conservative checks. This does not publish npm or bypass the separate
npm archive/install checks; the documentation publisher still enforces its own
unchanged-runtime and next-patch requirements.

CI selection, installer and dispatch wiring changes run guard tests rather than
native builds by themselves; unknown/native workflow changes retain full scope.
Future optimization includes compatible native-client caching and redundant build
setup. Retain deployment verification and exact-source provenance when reducing
work. Measured results belong on task #549; local checks are not hosted savings.

## Daemon development refresh and installation retention

Use `pnpm daemon:reload` (maintained `scripts/refresh-daemon.mjs`) for an installed
macOS development daemon. It builds the daemon and every workspace package it
bundles in dependency order (`pnpm --filter @lucidity/daemon... build`, so a changed
`shared` type is compiled before the daemon is), packs the checkout, validates the archive
and published dependency lock through the existing runtime installer, selects a
content-addressed installation, drains work through the authenticated local
admission gate, verifies process/local/relay readiness, and then cleans obsolete
installations. Repeating an identical archive reuses its verified installation.
Do not create new `.context` activation scripts or use build + `launchctl
kickstart`: the service executes its installed package, not the checkout build.

When running from an active coding turn, use `--prepare-only` to avoid waiting for
your own turn to drain. Run `--activate` from an independent terminal after work
finishes. A legacy loaded daemon without the admission contract is never stopped
by this command: preparation is retained, and the first activation requires
finishing work and stopping its standalone service before `--activate`. Subsequent
refreshes use the drain contract. No user database or configuration is migrated.

A run ends with `daemon <installation> active, pid <pid>` or with the first real error
and a non-zero exit, named by the step it stopped in. Leave the checkout alone while
it packs: a change is reported by file ("Source changed during packaging (apps/daemon/src/x.ts
was edited)"), including in a tree that was already dirty. The reason a prepare or
activation stopped is kept in `development-last-failure.json` beside the state, so a
later `--activate` with nothing prepared says why instead of only "No prepared
development refresh". A refresh cut off by its own restart (a shell started by the
daemon is ended with it) is finished by the next plain `pnpm daemon:reload`, which
verifies and resumes the earlier activation first and then asks you to run it again for
the current checkout; `--prepare-only` refuses and names `--activate` instead. The real
daemon is only restarted by activation, so the unit tests in `apps/daemon/src/updates`
run the same sequence against a fake service in a throwaway directory.

Other supported operations:

- `pnpm daemon:reload --inventory`: dry-run eligible and retained installations.
- `pnpm daemon:reload --cleanup`: the same guarded retention used after activation.
- `pnpm daemon:reload --archive /absolute/package.tgz --prepare-only`: inspect and
  prepare an existing locally built archive without rebuilding it.
- `--reference-file FILE` adds a nonstandard CLI/MCP configuration to reference
  discovery; `--protect SLOT` retains an extra installation during inventory or
  cleanup. Standard Lucidity, Claude, Codex, Cursor, desktop Claude and PATH CLI
  configuration, service definitions, loaded services and native child processes
  are inspected automatically.
- `--adopt-rollback-receipt FILE` with cleanup imports a completed historical
  readiness receipt whose exact entry matches a validated legacy installation.
  This records the receipt as historical evidence, not a fresh launch test.

Both `~/.lucidity/installations` and managed updater `runtimes` use one SQLite
store lease for installation, activation and cleanup. Keep active + one verified
rollback, plus every configured/running/pending/pinned bootstrap reference.
Additional references can therefore retain more than two installations. Cleanup
fails closed if references or ownership cannot be inspected. It rejects escaping
links and unknown directories; interrupted deletion is journaled and resumed.
Only marked abandoned staging is eligible. Worktrees, credentials, configuration,
Notes, conversations and runtime databases are outside the deletion boundary.

Reports live in the store's `.maintenance/cleanup-report.json`; development state
is in `.maintenance/development.json`. Cleanup errors are visible and do not undo
a healthy activation. A recorded rollback that is missing from disk, or has lost
its entry point, is a cleanup error. The development store then moves the record
to the newest other verified installation still on disk; with none left it keeps
reporting until an activation provides one. Don't delete installation folders by
hand to free space. A development daemon that answers its health check late is
asked up to three times before it counts as unhealthy. `reclaimedBytes` counts
allocated blocks removed, not an APFS free-space guarantee. Managed updates retain their pinned supervisor as well
as journal current/previous/pending runtimes. Production release signing, feeds
and deployment approval remain unchanged. Automatic Windows deletion currently fails closed pending a native owner ACL
verifier; preparation and activation remain available. Linux process discovery
and service behavior require native acceptance checks before release.
