# Hosted Desktop native acceptance

The [native acceptance workflow](../.github/workflows/desktop-native-acceptance.yml)
runs only on the exact approved `main` candidate. It reads the catalog,
staged installer artifacts, and GitHub approval records. It does not activate
the catalog or publish installers.

Run readiness, fresh setup and upgrade in three separate dispatches. Each
dispatch runs the three targets on clean hosted runners. The
[distribution gate](https://github.com/opencore-x/lucidity/pull/1124) checks
every target, its real observation, and cleanup from the original run attempts.
Windows also needs the official Tester baseline receipt. Ordinary PR jobs
produce no native receipts.

## Before packaging

Official Windows baseline staging and Desktop hosted signing start with the same read-only [prerequisite check](../scripts/desktop-release/check-prerequisites.mjs). It lists missing or misconfigured catalog, publication and native environment policies together. It also checks the approved key map, signature, validity, pause state and equality of the R2 and client responses. The PR baseline rehearsal stays isolated from production.

A green check cannot prove that credentials work. Before dispatch, confirm the three disposable identities, availability of the off-runner ticket issuer and the release reviewer, and the signing and runtime publication environments. Keep ticket creation until each protected job is ready. Use a fresh candidate daemon version if rebuilding would change any already public archive. Never overwrite an existing version.

## Protected account and ticket setup

Reserve one isolated Clerk user and Lucidity account for each platform. Use the
same identity for that platform's three scenarios. Each account must start
empty of real data, active work, other sessions and paired computers.

| Platform | Environment |
| --- | --- |
| Apple Silicon | `desktop-native-macos-arm64` |
| Intel Mac | `desktop-native-macos-x64` |
| Windows x64 | `desktop-native-windows-x64` |

Restrict each environment to the `main` branch, make the account in
`DESKTOP_RELEASE_OWNER` its sole required reviewer, and disable administrator
bypass. Set `DESKTOP_NATIVE_CLERK_USER` and `DESKTOP_NATIVE_ACCOUNT` as
environment variables. The workflow reads the existing repository variable
`DESKTOP_CATALOG_PUBLIC_KEYS`. The complete readiness proof requires three
distinct Clerk users and three distinct Lucidity accounts.

Run one phase at a time and wait for all its jobs to succeed before starting
the next phase. The workflow serializes dispatches. The three isolated target
jobs can run concurrently within a phase.

To approve all three together, wait until all three environments are pending
review and the reviewer is ready. For each target, confirm its distinct
disposable identity and mint a separate single-use Clerk sign-in ticket
off-runner, with an expiry of at most 600 seconds. Use the
[ticket preparation step](#prepare-a-ticket-off-runner) for each environment's
`DESKTOP_NATIVE_TICKET` secret. In [Review deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments),
select the three prepared environments and approve promptly. The reviewer can
also prepare and approve environments separately as they become ready. Remove
each environment's ticket secret once its job starts.

Queueing, preparation and installer work all count toward the time available
for redemption. The driver checks expiry before requesting sign-in and reports
the remaining seconds just before sending the ticket to Clerk. It rechecks that
the expected account is unpaired before approving the browser pairing. Readiness, fresh and upgrade receipts
bind the same account through digests, with the ticket and user identifiers
kept out of logs, arguments, artifacts and dispatch inputs. Keep the issuing
key off GitHub Actions. Follow [failed-run recovery](#recover-a-failed-observation)
before a fresh dispatch.

### Prepare a ticket off-runner

Configure the existing off-runner issuer to send one JSON object through a pipe.
Set `response` to the Clerk Backend SDK sign-in token response, which has
`token`, `userId` and `createdAt`. Set `expectedUserId` from the reviewed
environment mapping and `expiresInSeconds` to the actual lifetime passed to
Clerk. Keep the issuer key off Actions. With debug output and shell tracing off,
substitute the existing issuer command below and set `TICKET_ENV` to the
reviewed target environment. Use `DESKTOP_REHEARSAL_TICKET` for the baseline
rehearsal. [Clerk Backend SDK token response](https://clerk.com/docs/reference/backend/types/backend-sign-in-token)

```bash
(
  set +x
  set -o pipefail
  prepared=$(existing_issuer_command | node scripts/desktop-release/prepare-ticket.mjs) || exit 1
  printf '%s\n' "$prepared" | gh secret set DESKTOP_NATIVE_TICKET --repo opencore-x/lucidity --env "$TICKET_ENV"
)
```

The converter validates the expected user and an unambiguous creation time,
maps `token` to `ticket`, and emits whole Unix seconds. An earlier JWT expiry
shortens the window. Expired responses and lifetimes over 600 seconds fail
before the secret is written. Clerk verifies the ticket on redemption.
Approve only after the write succeeds. Keep
the response and converted ticket in pipes and shell memory, with neither
identifiers nor token values in command arguments, logs or files.

## Windows 0.7.2 Tester staging preflight

Windows Tester 0.7.2 and bundled daemon 0.19.2 are pinned to
`af27de1ed79174ce6be3f7d8e1175deffe510974` on `desktop/windows-tester-0.7.2-source`.
This commit changes only three version fields above the reviewed 0.7.1
shutdown backport. It keeps the scheduler fixes, lockfile, and per-user
Windows Tester install identity. The earlier 0.7.1 source refs and
[staging evidence](https://github.com/opencore-x/lucidity/actions/runs/53108904083)
remain separate.

From the trusted tooling checkout, fetch the baseline ref and run the
credential-free source check before executing the historical build:

```sh
git fetch origin desktop/windows-tester-0.7.2-source
node scripts/desktop-release/windows-baseline-source.mjs "$RELEASE_COMMIT" \
  af27de1ed79174ce6be3f7d8e1175deffe510974
```

After the workflow reaches approved `main`, run
[Desktop Windows baseline staging](../.github/workflows/desktop-windows-baseline.yml)
there with the exact Desktop Prerelease run ID and the reviewed catalog public
key-map SHA-256. Use a fresh dispatch after failure. Only the first attempt can
stage this build. Standard Windows x64 jobs bind both the approved workflow
commit and tree and the pinned historical build commit and tree. They use a
Windows-only daemon declaration. The existing Windows Tester workflow still
requires its build source and signing run to match approved main.

After packing, official staging checks the canonical 0.19.2 runtime URL before
packaging NSIS. A 404 permits staging. A populated URL must match the full
declared size and SHA-512. Any other result stops packaging. Keep the published
bytes and investigate a collision before another build. The PR rehearsal
reports its own declaration digest and never checks the public archive.
Catalog registration still requires the original hosted public verifier for
the exact staged runtime.

Review the successful build and verification jobs together. The
`desktop-windows-baseline-<run>-1` ZIP contains the exact EXE, managed source
archive, Windows runtime archive and build record. The separate
`desktop-windows-baseline-evidence-<run>-1` artifact contains `receipt.json`
with the ZIP ID and digest, EXE byte count and digests, exact daemon declaration,
and the observed manifest and archive SHA-256 from the installed setup. The
verification job checks the installed product version and signed-out launch.
It runs the same isolated login, scheduler, registry, process and shortcut
checks as signed-in acceptance. The receipt requires a verified uninstall
and clean workspace. A partial install or unresolved ownership fails the job.
Discard that VM and inspect the last reported phase before another attempt.
Baseline verification, Tester staging, readiness, fresh setup and in-place
upgrades allow three minutes per silent NSIS install. Each installer must
exit successfully before verification starts. A timeout fails the job even
if the EXE and setup files are present. There is no automatic retry.
The PR rehearsal uses an ephemeral public key and separately named
`desktop-windows-baseline-rehearsal-*` artifacts. Its independent verifier
installs the exact rehearsal ZIP and reports the same installed checks. These
artifacts are ineligible for release or authenticated readiness.
The fixed runtime needs separate immutable archive publication and signed
predecessor catalog approval.
Pin the resulting Windows installer in the readiness and upgrade jobs after
its staging receipt is reviewed. The readiness job proves paired startup and
teardown. The upgrade job keeps the install directory, profile and daemon data
across replacement by the exact candidate Tester. The PR rehearsal uses its own merge commit. Official staging requires the approved main commit. Both compare the install identity against the same pinned baseline and require newer stable Desktop and daemon versions. The Mac baselines continue to use
their existing reviewed pins.

## Reviewed inputs

Use `commit`, `prerelease_run`, and `keys_sha256` for all three phases. The first
two bind to the approved Desktop source. The key digest binds to the exact
reviewed catalog key map. For `readiness`, pin `catalog_sha256` to the current
signed predecessor bytes and leave `catalog_run`, `release` and `fresh_run` empty. The Mac
baseline download pins the published 0.7.0 installers by architecture
and expects the supported 0.19.0 managed daemon. Set `windows_baseline_run` to
the original successful official staging run for this source and approval.
Windows verifies the staging ZIP, independent installed receipt, and both setup
seal digests. The signed predecessor must support that exact Tester client and
0.19.2 daemon declaration. Both public hosts must serve
the same authenticated catalog before and after real browser pairing, daemon
readiness and scoped cleanup.

After catalog activation, dispatch `fresh` with the active catalog envelope
digest, the original successful `catalog_run`, and the exact activation plan
in `release`. Leave `windows_baseline_run` and `fresh_run` empty. Fresh installs
the verified staged candidate. After all three fresh jobs succeed, dispatch
`upgrade` with the same inputs and set `fresh_run` to that successful run ID.
Each upgrade job verifies fresh setup and cleanup for its target before
attempting sign-in. It installs the pinned baseline, pairs it, and replaces the
app at the same path before reopening the original profile. Windows recovers
its baseline from the plan's approved readiness run.

Both phases verify the packaged seal and read back the active signed catalog
after observation and cleanup. Each job uploads one immutable
`desktop-native-observation-<run>-<attempt>-<target>-<scenario>` ZIP with
`observation.json`. An upgrade receipt also pins its verified fresh run,
artifact ID and digest. Publication checks both runs' original attempts,
per-target owner approvals, the observation and upload steps, chronology,
receipts, and the exact candidate and catalog. It requires all six observations
and verifies the evidence again after publication approval.

The upgrade observer types a unique unsent task draft through the Tasks UI
and saves a unique Batch mode instruction through the existing Computer
Settings request. It verifies the draft and setting after the upgraded
Desktop reconnects to the same paired computer on the expected new daemon
version. Cleanup clears only that draft and restores only that setting, then
revokes the disposable pairing. No task is submitted and no model turn is
started. Ordinary fixtures verify ordering and failures. Live protected execution
still needs to demonstrate that
the exact installed builds preserve the two records.
The Windows upgrade verifies the candidate setup seal separately from the
retained baseline supervisor. Scoped teardown requires authenticated drain,
native task and process exit, and release of both ownership leases.

### Recover a failed observation

Read the final observation stage and any separate cleanup diagnostics. On
Windows, `windows-account-cleanup: unverified` means the Desktop detach,
Desktop sign-out or empty pairing check could not be confirmed. It can appear
after the candidate seal fails even if browser sign-out finished.

Before a fresh dispatch, check the exact target's disposable identity in the
Lucidity computer management view and in Clerk's session list. Remove only
residual pairings for that account, revoke any unspent ticket and end any
remaining sessions, including a session used for verification. Confirm the
computer list is empty and Clerk shows no active sessions. Keep that target
blocked if either check is inconclusive. Replace the ticket and start a new
dispatch after cleanup. Ticket expiry or runner disposal alone cannot verify
that an account is clear.
