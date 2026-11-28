# Release automation handoff, 25 October 2026

Current branch/CI policy: read [development and release workflow](development-workflow.md)
before using the historical commands below. Features target `dev`; `main`
promotion and supported mobile releases require a current prerelease receipt.
Use `pnpm --filter @lucidity/mobile release:beta` or
`pnpm --filter @lucidity/mobile android:release:internal` for guarded EAS
submission, and the `update:beta`/`update:production` wrappers for OTA. Raw EAS
workflow commands below are historical setup details, not approval bypasses.

The Play tester CLI passes live acceptance, and npm OIDC publication succeeded for
0.9.6 on 21 November after renewing its unused trust registration. Repeatable
publishing diagnostics remain deferred in Lucidity task #589, under #549. The
original CLI and npm workflow are merged; do not recreate them. This checkpoint
records verified work, not authorization to publish another version.

[PR #476](https://github.com/opencore-x/lucidity/pull/476) added the Playwright tester CLI in `b4367890`, merged as `1ff7ff87`. [PR #477](https://github.com/opencore-x/lucidity/pull/477) added npm trusted publishing in `c8ca5a4f`, merged as `b446058d`. Both preserve commit history. Do not recreate these changes.

## 21 November 2026: npm 0.9.6 published and verified

[PR #590](https://github.com/opencore-x/lucidity/pull/590) fixes the missing Linux
terminal prebuilds and was promoted through the guard to main
`dd65dd29c167558d2134b6740d80e6aa191aced1` after
[exact-candidate Prerelease approval](https://github.com/opencore-x/lucidity/actions/runs/44797596868).
[PR #630](https://github.com/opencore-x/lucidity/pull/630) also integrated it into dev.
The approved [0.9.6 publishing run](https://github.com/opencore-x/lucidity/actions/runs/44813903538)
built the Apple Silicon speech helper and passed all six global/local install
checks on Linux, Windows and macOS. Publication attempts 1 and 2 failed with
`ENEEDAUTH`, including after Ankit completed browser login. The matching trust
entry had been created on 24 October, after the last package publication on
13 October. npm documents a two-day expiry for an unused new registration.
Renewing only that entry, preserving the repository `opencore-x/lucidity`, workflow
`npm-package.yml`, existing publish permissions and no environment, recovered
OIDC publication. No stored npm token was added to GitHub.

Attempt 3's [publish job](https://github.com/opencore-x/lucidity/actions/runs/44813903538/job/136780207097)
succeeded at 07:54 UTC on 21 November against the same retained tested archive.
npm initially reported processing; the registry served 0.9.6 several minutes
later. Its `dist.integrity` matches the archive below. Do not retry an accepted
upload while registry processing is pending, or republish this version.
This verifies one real OIDC publication after trust renewal, not the future
reliability of the workflow. Task #589 retains that follow-up.

The tested archive is `opencorelabs-lucidity-0.9.6.tgz`, 5,637,479 bytes, from clean
source tree `9a1b5c72ec2d3d9f87d0f4ed9ee1f9ac2aec9e0c`. Its verified integrity is
`sha512-ifBUPMjrq0oLmZadydB0JnnrN8JJvqIAaiKtTmq50eP4ZOPG9Ci5CbdCgHxpuifmiyakGCI/iO/teD02SugwEQ==`.

The Mac runner is online. A redundant 706 MB remote pnpm cache restore caused a
15-minute desktop-job timeout; [PR #629](https://github.com/opencore-x/lucidity/pull/629)
uses its persistent local store instead. [Mac and Windows desktop acceptance](https://github.com/opencore-x/lucidity/actions/runs/44804949270)
passed on that dev change; the Mac job took 1m34s, including all 282 tests,
packaging, isolated renderer/IPC checks and OS encryption. Task #549 remains open
with timings and the unchanged Windows/Android retries recorded.

## Playwright live test completed

Himanshu (`hy897433@gmail.com`) was added to the selected `neucleosoft` internal-testing list on 23 October. The list was reloaded and verified, and the invitation email was verified in Gmail Sent. That used the existing signed-in Chrome session, not the new Playwright CLI. Do not resend the invitation. The verified opt-in URL was <https://play.google.com/apps/internaltest/4701680750401863998>.

The authorized live test for `ankitsejwal@gmail.com` passed on 25 October. The initial `check` returned `present: false`; `add` returned `present: true`, `added: true`, and `verified: true` after reloading and preserving the existing members. A separate `check` confirmed persistence, and another `add` returned `added: false`. Each command reopened the saved browser profile without another sign-in. All four commands returned the opt-in URL above. No email was sent to Ankit.

Two setup fixes were needed. Playwright's default `--use-mock-keychain` and `--password-store=basic` flags conflicted with regular Chrome's credential storage; commit `034c683b` excludes both. A disposable-profile check reproduced cookie loss with the old flags and verified persistence across two restarts with the corrected flags. The profile then contained both a personal Google account and `dev@opencore.in`. The previous `/console/u/0/` URL opened the personal account's terms page. The CLI now uses `authuser=dev%40opencore.in` without a fixed session index; Google resolved this to `/console/u/1/` for the successful live test. No personal-account terms were accepted.

For the next authorized tester addition:

```sh
pnpm play:testers check tester@example.com
pnpm play:testers add tester@example.com
```

The live test invoked `bash scripts/play-testers/run.sh`, the wrapper behind the pnpm script. If saving is interrupted, use `check` before retrying. The command returns the opt-in link and does not send email. Seven Chrome fixture tests pass, including both Google sign-in orders, preservation of members, duplicate handling, and rejection of a save the server did not retain.

The saved session lives at `~/.lucidity/browser/play-console` outside the checkout. Only one command or Chrome instance can use that profile at a time. When renewal is required, follow the [manual Chrome login instructions](play-internal-testing.md#manage-testers-from-the-terminal), sign in as `dev@opencore.in`, and select `opencore software`. Quit that instance with **⌘Q** without signing out before running the CLI. Closing only its window left Chrome holding the profile on this Mac. Google previously rejected the automated `login` command, so use regular Chrome for renewal. Other Google accounts can stay signed in. Source is in [scripts/play-testers](../scripts/play-testers/).

Archiving this worktree does not remove the saved browser profile. Once these fixes are on `main`, any up-to-date checkout on this Mac can reuse it. The signed mobile 0.12.0 artifacts and store receipts are also outside this checkout at `~/.lucidity/releases/0.12.0-eas-2026-10-24/`; see the [release receipt](mobile-release-2026-10-24.md).

## Original 25 October setup and commands for future approved releases

The [workflow](../.github/workflows/npm-package.yml) uses npm OIDC authentication.
The historical checks below predate the successful 21 November publication above.
On 25 October package-side trust was not inspected: local `npm whoami` returned
HTTP 401, and no package publication was performed. `0.9.5` was the source version
then and is only a historical example, not an instruction to republish it.

GitHub-hosted jobs also could not start then because account payments failed or the spending limit needed increasing. Both PRs had this infrastructure failure before any steps ran; see [the npm PR's failed job](https://github.com/opencore-x/lucidity/actions/runs/40006564034/job/120595865041). Recheck runner availability before attempting a release. Local validation passed five archive tests, source-version and syntax checks, and actionlint 1.7.12. The hosted install matrix and real OIDC publication were unverified at that point; the 21 November evidence supersedes that limitation.

For routine approved releases, use the dispatch command below without a local
npm login or trust inspection. GitHub authenticates the publish job through OIDC;
local `npm whoami` or `npm trust list` returning 401 does not establish a release
blocker. The successful 21 November publication validated the renewed trust.

Only for initial setup or a confirmed package-settings repair, authenticate to
npm and inspect existing trust. The local npm was 10.9.2, so use a compatible newer
CLI for `npm trust`; this invocation uses the version pinned in the workflow
without replacing the global npm:

```sh
npm exec --yes --package=npm@11.21.0 -- npm login
npm exec --yes --package=npm@11.21.0 -- npm trust list @opencorelabs/lucidity
```

If the required configuration is absent, add it for this package, repository and workflow, with direct publishing allowed and no environment name:

```sh
npm exec --yes --package=npm@11.21.0 -- npm trust github @opencorelabs/lucidity --repo opencore-x/lucidity --file npm-package.yml --allow-publish
```

Initial login/trust setup can require browser authentication and 2FA. Preserve
validated and unrelated trusted publishers. No stored npm token is required for
the GitHub job. Configure new trust close to the release: [npm expires a new
configuration](https://docs.npmjs.com/trusted-publishers/) if its first successful
publish does not happen within two days. This initial-validation deadline is not
a recurring login or trust-renewal requirement. A successful local login or dry
run does not verify OIDC. Follow the [runbook's authentication diagnostics](../npm/README.md#building-a-release)
if an actual workflow publish fails; do not use local login as the default repair.

The workflow does **not** run on ordinary branch pushes or PRs. Pushing an `npm-v*` tag runs checks only. Manual dispatch also runs checks only unless `publish=true` is supplied. General PR CI is separate.

```sh
# Check a candidate without publishing:
gh workflow run npm-package.yml --ref main

# Only for the next explicitly approved, unpublished stable version:
gh workflow run npm-package.yml --ref main -f publish=true -f version=X.Y.Z

# Inspect the resulting run and confirm its commit and outcome:
gh run list --workflow npm-package.yml --limit 5
gh run view RUN_ID --json headSha,status,conclusion,jobs,url
```

Publishing requires `main` and an exact match with `npm/package.json`. It builds the speech helper on Apple Silicon, verifies the same archive through six global/local install jobs on Windows, macOS and Linux, and only then publishes from the job with OIDC permission. The archive guards check its version, repository, integrity and required speech files. After the first authorized publication, record the run URL, source commit and registry version/integrity here. See [the npm release runbook](../npm/README.md#building-a-release) for the complete build and setup instructions.

Focused checks, when their inputs change:

```sh
npm test --prefix scripts/play-testers
node --test scripts/check-npm-release.test.mjs
actionlint .github/workflows/npm-package.yml
```
