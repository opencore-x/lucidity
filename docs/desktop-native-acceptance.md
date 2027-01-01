# Hosted Desktop native acceptance

The [native acceptance workflow](../.github/workflows/desktop-native-acceptance.yml)
runs only on the exact approved `main` candidate. It reads the catalog,
staged installer artifacts, and GitHub approval records. It does not activate
the catalog or publish installers.

**Release gates remain closed.** Readiness can observe the published Mac
baseline on either architecture. Windows still lacks verified authenticated
service startup and per-user cleanup. Its required job fails without accessing
credentials or writing a receipt. Each Mac target can assemble its receipt only
after both live post-activation jobs and their cleanup pass in the same original
run attempt. The complete run still fails the three-target requirement from the
[distribution gate](https://github.com/opencore-x/lucidity/pull/1124)
while Windows is blocked. Ordinary PR jobs produce no native receipts.

## Protected account and ticket setup

Reserve a different disposable account for each target and scenario. Each
account must start with no real data, active work, other sessions or paired
computers. Use these environment names.

| Scenario | Apple Silicon | Intel Mac |
| --- | --- | --- |
| Readiness | `desktop-native-readiness-macos-arm64` | `desktop-native-readiness-macos-x64` |
| Fresh candidate | `desktop-native-fresh-macos-arm64` | `desktop-native-fresh-macos-x64` |
| Upgrade | `desktop-native-upgrade-macos-arm64` | `desktop-native-upgrade-macos-x64` |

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
The Mac job must get through preparation and reach browser redemption before
expiry. Each scenario gets its own job, disposable login and ticket. Keep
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
across replacement by the exact 0.8.0 Tester. The Mac baselines continue to use
their existing reviewed pins.

## Reviewed inputs

Use `commit`, `prerelease_run`, and `keys_sha256` for both phases. The first
two bind to the approved Desktop source. The key digest binds to the exact
reviewed catalog key map. For `readiness`, pin `catalog_sha256` to the current
signed predecessor bytes and leave `catalog_run` and `release` empty. The
shared baseline download pins the published 0.7.0 installers by architecture
and expects the supported 0.19.0 managed daemon. Both public hosts must serve
the same authenticated catalog before and after real browser pairing, daemon
readiness and scoped cleanup.

For `acceptance`, use the active catalog envelope digest, the original
successful activation run, and the exact activation plan JSON. The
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
started. The published baseline supports both paths. Ordinary fixtures verify
ordering and failures. Live protected execution still needs to demonstrate that
the exact installed builds preserve the two records.

## Windows ownership and cleanup

The Windows cleanup helper is available for the future protected observer.
It checks both NSIS registry views for the Stable and Tester keys, checks the
Tester shortcuts and updater task for the runner login SID, and requires empty
Desktop and daemon roots. It uses a private scratch directory for the Tester
installation and profile. After the verified installer runs, it records the
exact per-user registry values and the scoped uninstaller's digest.

The Windows fresh observer requires the exact installed seal and idle paired
computer before requesting product disconnect and sign-out. It closes Desktop
and Chrome before asking the recorded supervisor for an authenticated local
drain and stop. The helper rechecks the expected task definition, verifies
native process exit, and holds both existing ownership
leases across task removal. It runs only the recorded per-user uninstaller,
checks the task, registry and shortcuts again, and removes only its profile
and daemon roots. A changed definition, active process, unobserved partial
install or incomplete teardown fails the scenario and leaves the unverified
state for disposal with the hosted runner.

The ordinary Windows fixture inspects the real empty login and removes a
private fixture profile. Local fixtures check partial install, active and
foreign state and teardown failures. The release workflow still blocks
Windows until an authenticated run proves both startup and teardown.

The installed Windows x64 Desktop updater can publish the existing authenticated
local handover only after checking its private paths, the bundled Node and
supervisor bytes, and the matching enabled and running task for the login SID.
An ordinary hosted fixture uses a synthetic scheduled supervisor and daemon to
check discovery, acknowledgement, native process and task exit, and both
released ownership leases through the same shutdown adapter as the observer.
Older staged daemons lack the endpoint. The release observer still requires the
signed installer and daemon built with this support and a live authenticated run.

The Windows baseline observer takes an installer and setup seal verified against
the official staging receipt. Readiness requires the reviewed predecessor
catalog to support that managed daemon. Upgrade uses the active candidate
catalog and requires the baseline to reach paired, idle readiness before any
daemon update makes its original runtime unavailable. Keep the baseline profile
and install path, save an unsent task draft and a disposable daemon setting,
then close Desktop and Chrome before replacement. Check the staged candidate
seal before reopening Desktop, then verify the same pairing and both retained values.
The recorded baseline supervisor owns shutdown even if the managed child has
advanced. Both scenarios need verified native teardown before they can succeed.
