# Hosted Desktop native acceptance

The [native acceptance workflow](../.github/workflows/desktop-native-acceptance.yml)
runs only on the exact approved `main` candidate. It reads the catalog,
staged installer artifacts, and GitHub approval records. It does not activate
the catalog or publish installers.

Each target can assemble its receipt only after both live post-activation jobs
and their cleanup pass in the same original run attempt. The
[distribution gate](https://github.com/opencore-x/lucidity/pull/1124) requires all
three targets. Windows also requires the official Tester baseline staging tools
and receipt from [the baseline rollout](https://github.com/opencore-x/lucidity/pull/1141).
Ordinary test jobs produce no native receipts.

## Before packaging

Official Windows baseline staging and Desktop hosted signing start with the same read-only [prerequisite check](../scripts/desktop-release/check-prerequisites.mjs). It lists missing or misconfigured catalog, publication and native environment policies together. It also checks the approved key map, signature, validity, pause state and equality of the R2 and client responses. The PR baseline rehearsal stays isolated from production.

A green check cannot prove that credentials work. Before dispatch, confirm all nine disposable identities, availability of the off-runner ticket issuer and the release reviewer, and the signing and runtime publication environments. Keep ticket creation until each protected job is ready. Use a fresh candidate daemon version if rebuilding would change any already public archive. Never overwrite an existing version.

## Protected account and ticket setup

Reserve a different disposable account for each target and scenario. Each
account must start with no real data, active work, other sessions or paired
computers. Use these environment names.

| Scenario | Apple Silicon | Intel Mac | Windows x64 |
| --- | --- | --- | --- |
| Readiness | `desktop-native-readiness-macos-arm64` | `desktop-native-readiness-macos-x64` | `desktop-native-readiness-windows-x64` |
| Fresh candidate | `desktop-native-fresh-macos-arm64` | `desktop-native-fresh-macos-x64` | `desktop-native-fresh-windows-x64` |
| Upgrade | `desktop-native-upgrade-macos-arm64` | `desktop-native-upgrade-macos-x64` | `desktop-native-upgrade-windows-x64` |

Restrict each environment to the `main` branch, make the exact account in
`DESKTOP_RELEASE_OWNER` its sole required reviewer, and disable administrator
bypass. The job verifies its exact runner, attempt, branch policy and recorded
owner approval. Use the existing repository variable
`DESKTOP_CATALOG_PUBLIC_KEYS`. Set `DESKTOP_NATIVE_CLERK_USER` and
`DESKTOP_NATIVE_ACCOUNT` as environment variables.

Only after reviewing the waiting job, mint a single-use Clerk sign-in ticket
off-runner for that environment's user, with an expiry of at most 600 seconds.
Immediately before approving the job, pass the JSON object through stdin to
the environment secret `DESKTOP_NATIVE_TICKET`. Use `ticket` and `userId` from
the issuance response, with `issuedAt` and `expiresAt` as Unix seconds.
The job must get through preparation and reach browser redemption before
expiry. The driver rechecks expiry before requesting sign-in and before
sending the ticket to Clerk. If either check fails, inspect cleanup and use
a fresh dispatch. Each scenario gets its own job, disposable login and ticket. Keep
the issuing key off GitHub Actions and keep ticket values out of dispatch
inputs, command arguments, logs and artifacts. Remove the environment secret
once the job starts. A failed or canceled job requires checking that no
session or pairing remains, revoking anything left over and using a new
ticket with a fresh dispatch. Ticket expiry alone does not end a session.

## Windows 0.7.1 Tester staging preflight

The proposed Windows baseline source is `a7779c00f040cd1691e00ec7b97d1ac7f1c466a9`
on `desktop/windows-tester-0.7.1-shutdown-source`. It adds verified supervisor
shutdown directly over `4eca2e1634280c301a7db74407aba82b6f3c95ae`, which starts
from published 0.7.0 and carries the scheduler fixes from #1140. It keeps Desktop
0.7.1, bundled daemon 0.19.1, the lockfile and Windows Tester install identity.
The original `desktop/windows-tester-0.7.1-source` ref remains available with
its [earlier rehearsal](https://github.com/opencore-x/lucidity/actions/runs/53096159053).

From the trusted tooling checkout, fetch the baseline ref and run the
credential-free source check before executing the historical build:

```sh
git fetch origin desktop/windows-tester-0.7.1-shutdown-source
node scripts/desktop-release/windows-baseline-source.mjs "$RELEASE_COMMIT" \
  a7779c00f040cd1691e00ec7b97d1ac7f1c466a9
```

After the workflow reaches approved `main`, run
[Desktop Windows baseline staging](../.github/workflows/desktop-windows-baseline.yml)
there with the exact Desktop Prerelease run ID and the reviewed catalog public
key-map SHA-256. Use a fresh dispatch after failure. Only the first attempt can
stage this build. Standard Windows x64 jobs bind both the approved workflow
commit and tree and the pinned historical build commit and tree. They use a
Windows-only daemon declaration. The existing Windows Tester workflow still
requires its build source and signing run to match approved main.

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
The baseline verifier allows three minutes for silent NSIS completion. Its
checks start after the installer exits successfully. The other Windows install
paths keep their two-minute deadline.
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

Use `commit`, `prerelease_run`, and `keys_sha256` for both phases. The first
two bind to the approved Desktop source. The key digest binds to the exact
reviewed catalog key map. For `readiness`, pin `catalog_sha256` to the current
signed predecessor bytes and leave `catalog_run` and `release` empty. The Mac
baseline download pins the published 0.7.0 installers by architecture
and expects the supported 0.19.0 managed daemon. Set `windows_baseline_run` to
the original successful official staging run for this source and approval.
Windows verifies the staging ZIP, independent installed receipt, and both setup
seal digests. The signed predecessor must support that exact Tester client and
0.19.1 daemon declaration. Both public hosts must serve
the same authenticated catalog before and after real browser pairing, daemon
readiness and scoped cleanup.

For `acceptance`, use the active catalog envelope digest, the original
successful activation run, and the exact activation plan JSON. Leave
`windows_baseline_run` empty. Windows upgrade and aggregation recover the same
baseline from the plan's approved, pre-activation readiness run. The
fresh job installs the verified staged candidate. The upgrade job installs
the pinned baseline, pairs it, then replaces the app at the same path and
reopens the original profile. Both use the reviewed packaged seal and check
the active signed catalog again after observation and cleanup. Each job then
uploads one immutable `desktop-native-observation-<run>-<attempt>-<target>-<scenario>`
ZIP containing only `observation.json`. The record pins the approved source,
plan, catalog, installer and daemon seal, plus the actual job and scenario.

The credential-free `Native acceptance (<target>)` job rechecks the staged
installer and signed catalog. It verifies the fresh and upgrade jobs' protected
approvals, completed observation and upload steps, artifact digests and
creation times. Both observations must match the rechecked target and every
required result, including cleanup. It verifies the live catalog once more
before uploading `desktop-native-acceptance-<run>-<attempt>-<target>` with only
`acceptance.json`. The distribution gate separately requires the original
complete successful run and all three target receipts. Use a new dispatch
if any job or cleanup fails. Rerun attempts cannot reuse an observation.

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
