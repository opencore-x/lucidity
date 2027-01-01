# Automatic computer updates

Decision store: Lucidity task #524 (`01a17db6-fbe1-72f4-bbaa-86b28cb68f0a`), agreed on 27 October 2026. The task keeps the product decisions and dated implementation evidence; this document keeps the current technical checkpoint. Dashboard release bubbles and the website changelog are a separate task, #523.

## Provider readiness checkpoint, 27 November 2026

Task #593 is implemented locally through `d7bc50f8`: provider pins and regenerated
protocol at `190eae19`, automatic model selection and saved-model recovery at
`a0ca277c`, then the weekly SDK freshness report. Codex is pinned to 0.172.0 and
Claude Agent SDK to 0.3.332 (bundled CLI 2.1.332). Authenticated Mac smoke checks
passed tool use, permission boundaries, steering, interruption, resume and scoped
MCP; Claude's image/resume check uses a fixed image instead of the changing app
icon. Codex used the catalog-recommended `gpt-6.2-sol`. Catalog membership remains
distinct from subscription entitlement.

Automatic choices stay automatic in saved workspace/agent preferences and follow
the provider recommendation on each turn. Missing saved models stop before
inference with a settings recovery message; explicit choices remain intact.
Runtime/daemon/desktop checks, TypeScript builds, exact runtime/protocol checks,
desktop browser acceptance and offline frozen-lock validation pass. The freshness
script reports both pins current; its weekly schedule is not active until the
workflow reaches the default branch. Upgrades still require reviewed PRs.

The rebuilt managed verification archive comes from clean `d7bc50f8`, with 1,099
files and no original first-party sources/maps. Its retained test version 0.9.6
must not be published over the existing release. Clean local/global installs pass
CLI and daemon imports, native PTY, exact provider binary/Codex RPC probes,
standalone registration and both 50-tool MCP entrypoints on darwin-arm64.
See [the license recheck](license-audit.md#provider-sdk-recheck-27-november-2026)
for its SDK declarations and remaining distribution-review limits. These changes
are not merged, installed into the running daemon, signed or released. The release,
enrollment, native speech and installed-account acceptance work below remains.

Evidence is under `.context/provider-*.log`, `.context/provider-archive-audit.json`,
`.context/provider-license-audit.json`, `.context/composer-check/` and
`.context/personal-check/`; the package receipt is `dist/npm-managed/pack-report.json`.

## Installer checkpoint, 26 November 2026

The complete Apple Silicon desktop installer is now Developer ID signed and
Apple-notarized, built from clean `68f89eaafe621a8cb746a54e46e752627c3c856a`
(tree `49d0e67908d92fe0fe9aab5d9fabfb815bed5501`), desktop version `0.1.2`,
using the finalized daemon payload below. The user explicitly approved sending
this bundled app and daemon to Apple; the earlier upload approval blocker is
resolved. Submission `56fc43be-a9e0-45e3-b00d-b52a14da7094` was accepted with
no issues. The app passes `xcrun stapler validate`, deep/strict code-signature
verification and Gatekeeper assessment as `Notarized Developer ID`.

The DMG is 420,051,085 bytes and passes `hdiutil verify`; the ZIP is 413,968,186
bytes and passes CRC verification plus exact SHA-256 checks of all 17,292 embedded
daemon files. All five artifact receipt hashes match. Packaging audited 114
allowlisted application files and verified the unchanged daemon manifest and all
36 embedded native signatures against Developer ID team `H4JB3X394X`. The files
and receipt are under `apps/desktop/release/`, in directory
`macos-arm64-0.1.2-49d0e67908d92fe0fe9a-setup-b5ed31dec9d08c69a6f8-installer`.
These are retained acceptance artifacts, not published updates or a final
versioned release batch.

An app copied from the read-only DMG into an isolated Applications directory
retained its stapled ticket, Gatekeeper trust, deep/strict signature verification
and all 17,292 payload hashes. Its signed-out renderer, sandbox and scoped IPC
smoke checks passed. Separate launches quit normally with exit code zero and
preserved a profile file and browser storage across same-version relaunch.
The real installed app, account and daemon service were not changed. This does
not establish authenticated pairing, background service/reboot, N-to-N+1 upgrade,
company-network, physical Intel or Windows acceptance.

The configured feed is `https://api.lucidity.my/computer-releases/catalogs/internal.json`.
`api.lucidity.build` serves the same catalogs and archives, but setup payloads keep the
`.my` feed for now. A bootstrap refuses a changed `feedUrl` (`prepareUpdateBootstrap` and
`validateChange` in `bootstrapUpgrade.ts` compare it exactly), so moving existing installs
needs a daemon change that treats both names as one feed. A payload's `release` must also
equal the catalog entry for that version, archive URL included, so never rewrite the
URLs of versions already in the catalog. New versions may use `.build` archive URLs as long
as the payload and the catalog carry the same ones.
Its hosting route is now enabled on the existing DigitalOcean server using
`e436c11b` plus cache fix `cfb22972`; the public directory remains empty and the
catalog still returns 404. Caddy validation, isolated route/cache tests and live
API HTTPS checks passed. See [hosting acceptance](../infra/daemon-updates/README.md)
for receipts and remaining public website checks. Production catalog publication
and immutable client enrollment remain prerequisites for managed setup.

The owner approved switching Lucidity-owned code to the existing commercial
license on 26 November. See [the license audit](license-audit.md) for the
repository/dependency inventory and preserved third-party terms. The retained
notarized candidate and npm 0.9.6 still contain the old AGPL source payload;
they are historical acceptance artifacts, not the next commercial release.
Commercial licensing is committed at `67e39448`. Compiled-only package assembly
is implemented and passes isolated local/global package/CLI/MCP verification; see the
audit for evidence and the unbuilt optional speech-helper limitation. A new immutable release version
and rebuilt, signed, exact-candidate verification are needed before release. Catalog
publication and client enrollment remain unfinished.

Evidence: `.context/bundled-mac-notarized-68f89eaa.log`,
`.context/bundled-mac-notary-result.json`, `.context/bundled-mac-stapler.log`,
`.context/bundled-mac-gatekeeper.log`,
`.context/bundled-mac-distribution-{signature,payload,dmg}.log`,
`.context/bundled-mac-distribution-archives.json`,
`.context/notarized-install-acceptance/` and
`.context/bundled-catalog-reachability.txt`. The isolated installed copy was
removed after acceptance; its reports/profiles and the notarized DMG/ZIP remain.

The previous ad-hoc test installer from `0ab7beb2` is superseded. Its verified
419,562,058-byte DMG and reports remain, but its duplicate ZIP/blockmap and older
unpacked app copies were removed for disk space. Earlier fixture payload/build
stores under `.context/payload-preparation/` and
`.context/mac-payload-signing/payload` were also removed; their manifests and
reports remain. The fresh finalized signed payload and complete update archive
are retained.

## Bundled runtime checkpoint, 25 November 2026

The approved installation direction is one desktop installer containing the
private Node/npm toolchain and complete daemon dependencies, with an independent
background service. Managed daemon updates download complete signed platform
archives; they never run npm or fall back to npm downloads. The optional headless
npm distribution and build-machine dependency resolution remain separate.

The eight bundled-delivery changes through `4e13dda3` are integrated into `dev`
at `1b3b05e1` (PR #671; GitHub metadata lagged the Git merge). The next local
change, `15bb1eb3`, adds explicit build-machine dependency preparation. This
resolves the published source lock in a separate build store, preserves its
exact release receipt, and never enables npm in managed client installation.
All 21 installer checks and the daemon build pass for that change.

A fresh Apple Silicon acceptance source was built from clean `15bb1eb3`, then
assembled with the prepared Ed25519 public trust and planned direct HTTPS feed.
It contains 17,292 files / 782,233,069 bytes before signing. All 36 native files
were signed and verified; bundled Node 22.17.0 passed an actual PTY child and
SQLite query, and npm 10.9.2, Codex 0.160.0 and Claude 2.1.287 version probes
passed. Its 254,913,418-byte complete archive installed through one simulated
download with npm unavailable; all 35 daemon native signatures and the fresh
installed runtime/PTY load passed. Evidence is under `.context/fresh-bundled-candidate/` and
`.context/release-build-tests.log`. No installed service or production feed was
changed. The public trust fingerprint is
`f76c59f4571077f17b9b2380bbf01236abe2fdb0673646abbb37171b6b8e69ce`;
private signing material remains outside the checkout and payload. The finalized
installer payload is `.context/fresh-bundled-candidate/final-payload`, with
manifest SHA-256
`b5ed31dec9d08c69a6f89c04cce2074ea111cd3c5924335e8a56a58be20520fb`.
Its final declaration and verified archives are in the adjacent `release/`
directory. Finalization preserved all signed executable bytes. Temporary build,
unsigned and intermediate signed copies were removed after verified retention.

This is local acceptance material using the existing package version `0.9.6`,
not a new published release. Choose the final release version and rebuild the
exact reviewed candidate before publication; never replace an existing version
with different source bytes. Earlier integrated validation remains 103 focused
checks plus the older signed-payload round trip and isolated Caddy route check;
it does not establish fresh installed-account acceptance.

Next, in dependency order:

1. Prepare the remaining target-platform candidates and the final versioned
   release batch. The retained fresh acceptance candidate declares arm64 only;
   keep source, trust, platform and final archive receipts together. Do not
   distribute the older fixture payloads or publish this test version.
2. Configure immutable client release enrollment and stage approved artifacts
   using [the hosting runbook](../infra/daemon-updates/README.md). Activate the
   signed catalog only after native/compatibility acceptance and release approval.
3. Build fresh signed/notarized installers and verify clean-account pairing,
   background readiness with desktop closed, login/reboot, real N-to-N+1 updates,
   interruption and rollback on Mac/Windows, including the company network.
4. Finish the separate supervisor/toolchain migration work: full process-tree
   exit proof, protected helper provisioning and remaining native OS acceptance.
   Main promotion still requires exact-candidate Prerelease approval.

## Direct-child ownership checkpoint, 25 November 2026

The managed runner now records direct daemon launches in the supervisor journal.
A reservation commits before fork; the child PID is saved before readiness can
open admission. After supervisor failure, a recorded live PID blocks restart even
if the orphan has already released its daemon lease. Only an observed child exit,
failed spawn or an ESRCH probe retires the receipt. PID reuse and probe errors
block; a crash before PID publication leaves an unknown launch that requires
independent inspection. Receipts contain a separate launch UUID, never the IPC
authentication token. Existing ownership checks remain required.

The regression fails with the receipt exit check disabled. On Mac, the initial
child/process/journal run passes 33 checks and the final affected child/process
run passes 23, covering 35 distinct checks. The final daemon build passes. Tests
include abrupt supervisor exit, a real orphan deliberately held alive after lock
release, failed reservation/PID/retirement writes and synchronous spawn failure.
Logs: `.context/child-launch-before.log`, `.context/child-launch-mac.log` and
`.context/child-launch-mac-final.log`. Windows transfer and a subsequent SSH probe
both timed out on 25 November; native Windows validation of this change remains
pending. No installed service was changed.

This covers future direct daemon children launched by the updated runner. Empty
receipts cannot prove absence of legacy processes, and older supervisors ignore
the additive table. It does not prove launcher/supervisor exit or track provider
descendants, so it cannot yet replace `stoppedOwnership`'s independent callback.
Next: finish that process coverage and protected provisioning, remaining OS
adapters and production integration, then installed-account acceptance. Resume
Windows testing with `childLaunch.test.ts`, `processHost.integration.ts` and
`journal.test.ts`, plus their fixtures, when the test PC is reachable.

The bootstrap and real-process integration suites run via `pnpm --filter
@lucidity/daemon test:bootstrap` and `pnpm --filter @lucidity/daemon test:process`.
The normal daemon test command runs both, and the crash suite, after its
ordinary test files, and still runs them when an earlier suite fails.

`--test-timeout` limits each test file, not each test. Measured on the Mac mini
on 7 December 2026 with a load average of 9 to 17 from other work: the heaviest
ordinary file took 98 seconds alone and 107 seconds at four files at once, and
the bootstrap file took about 110 seconds. Both have a 300-second budget; the
process and crash files take about 50 seconds and keep 120. Four files at once
took 261 seconds with no failures. Node's default of nine took 215 seconds and
failed eight tests on their own startup and child-process timers. Fixtures that
fork a daemon child now give it 30 seconds to start, and one-shot crash scripts
get 60.

## Previous checkpoint, 24 November 2026

Handover cancellation now retains durable replay receipts. Releasing journal
ownership and recording an incomplete cancellation commit together; successful
policy recovery records completion separately. After restart, a completed reply
can be replayed without touching a newer handover, while an interrupted recovery
must run policy checks again. Shutdown or failed recovery cannot create a success
receipt. Cancelled UUIDs cannot prepare another handover. Receipts are retained in
an additive SQLite table; the normal journal document stays compatible with old
readers. Older executables do not implement these replay guarantees, and
cancellations that predate receipts remain unrecognized rather than inferred.

The lost-reply regression failed before the fix. The complete service/journal
suites then passed 60 Mac and 61 Windows checks, followed by seven final affected
checks per OS, including authenticated reply replay, abrupt process exit, atomic
write failure and rejection of newer-owner takeover. Build/typechecks pass.
The first Windows attempt lacked a test source dependency; the isolated source
set was restored before its passing run. This is isolated journal/service
coverage, not installed-account acceptance. Logs: `.context/cancel-replay-before.log`,
`.context/cancel-replay-mac-full.log`, `.context/cancel-replay-mac-final.log` and
`.context/windows-transfer/cancel-replay-final.log` and `cancel-replay-focused.log`.

Replacement verification now waits for delayed supervisor control publication
after native launch, using one deadline for discovery and authenticated prepare.
Only a missing path is retried, with native identity checked each time; invalid
permissions/descriptors and uncertain requests still fail. Resume and shutdown
are not automatically retried. All 12 replacement-control checks pass on both
OSes; three affected Windows tests pass again after the final deadline ordering
change, with Mac build and Windows typecheck. The combined native Windows forward
and rollback scenarios also pass without the harness's extra startup waits;
temporary jobs are removed. Logs: `.context/control-publication-mac.log`,
`.context/windows-transfer/control-publication-final.log` and
`.context/bootstrap-native/windows-helper-publication.log`.

`windowsBootstrapReplacement` now binds the adapter's pre-launch check to a
durable bootstrap migration receipt and the operator-provisioned request. It
revalidates the selected config, exact saved service definition (including UTF-16
encoding), prepared package/release provenance, supervisor entry and Node/npm
availability before registration or a launch retry. Native registration XML must
also match the receipt. Validation runs without reacquiring the supervisor/daemon
locks, so the caller can hold stopped ownership through registration. It refuses
missing runtime stores rather than recreating them. Restoring the previous
version does not require a healthy candidate config.

`prepareBootstrapUpgrade` now saves recovery data before the helper drains the
service. It takes only the runtime-store lease, preserves the registered service
and journal, and does not fetch or execute a candidate. The receipt can therefore
restore the previous definition even when migration never started or the feed is
offline. A receipt alone still cannot authorize launch.

`bootstrapUpgradeOperations` binds real migrate/restore/pre-launch callbacks to
the request hash saved in the helper intent. The hash covers both configs,
Node paths, definitions, daemon ownership directory and service encoding.
Recovery refuses changed or missing receipts instead of preparing them again.
`windowsBootstrapMigration` uses these callbacks and receipt-derived definitions;
only native identity and stopped-process ownership remain caller-provisioned.
Migration takes its own supervisor/daemon leases, outside the registration guard.
Process-exit discovery, protected request provisioning and production activation
remain open. Prepared-file validation is not fresh catalog approval or readiness;
supervisor startup still enforces those checks.

The `--helper` mode now combines real Windows scheduled supervisors, private
control discovery, authenticated drain/shutdown/resume, both ownership leases,
receipt-bound migration and a fresh helper process after a deliberately lost
migration reply. Both forward completion and candidate rejection followed by
rollback pass with Node 22.17.0/npm 10.9.2 and 22.23.5/10.9.9. Each successful
scenario removes its temporary task and directory. Run it with the same four
toolchain paths as below, preceded by `--helper`.

The fixture uses one supervisor process holding both leases, a known fixture PID
for exit proof, an empty work drain and a synthetic identity/work marker. It does
not establish production process discovery, real daemon/provider readiness,
installed-account preservation or reboot acceptance. An initial run exposed a
non-idempotent cancellation callback in the fixture; its temporary task was
cleaned up, diagnostics retained, and both scenarios passed after matching the
service's cached cancellation promise. Logs:
`.context/bootstrap-native/windows-helper-combined.log` and
`.context/bootstrap-native/windows-helper-combined-final.log`.

The native toolchain harness now exercises these callbacks with a real temporary
LaunchAgent/Task Scheduler registration, including recovery preparation while
registered, abort before candidate preparation, independent-process retries,
launch after migration and exact rollback. It passes against `6d86804c` on Mac
(Node 22.17.0/npm 10.9.2 to Node 24.9.0/npm 11.6.0) and Windows (22.17.0/10.9.2 to
22.23.5/10.9.9). Temporary jobs and fixture directories were removed on success.
The initial Mac invocation used a nonexistent npm path and failed before creating
a fixture; the corrected path and final rerun pass. Logs:
`.context/bootstrap-native/mac-intent-final.log` and
`.context/bootstrap-native/windows-intent-final.log`. This harness uses synthetic
packages and explicit stopped services, not authenticated helper orchestration
or a real account upgrade.

A follow-up regression reproduced an intervening installation change: both old
config and definition could change after preparation, causing independent
migration to switch the new pair before the binding noticed another receipt.
The bound hash is now checked against the freshly read installation under
migration ownership, before fetching or writing recovery/service files. Rollback
also validates its freshly read receipt against the bound hash. The regression
failed before the fix; it and three affected checks pass on Mac and Windows,
with build/typechecks. Logs: `.context/bootstrap-intent-regression-mac.log` and
`.context/windows-transfer/bootstrap-intent-regression.log`.

At `5eb06756`, all 26 bootstrap/adapter checks pass on each of Mac and Windows, along with
the Mac daemon build and isolated Windows typecheck. New checks cover recovery
preparation under live leases, early abort, offline migration, immutable intent
and receipt rejection, and helper reopen after a lost migration reply followed
by rollback. The helper uses real durable state and migration; scheduler and
readiness responses remain simulated. Logs:
`.context/bootstrap-migration-full-mac.log` and
`.context/windows-transfer/bootstrap-migration-native.log`.

The earlier receipt-validation suite covered 23 distinct checks per OS. Mac passed the full
suite and all four affected checks after final provenance guards. Windows passed
22 initially; the Linux fixture's Windows-path escaping assertion was corrected
at `80f94844`, then that case and all four final receipt checks passed. Mac build
and isolated Windows typecheck pass. Logs: `.context/bootstrap-prepared-mac.log`,
`.context/bootstrap-prepared-mac-final.log`,
`.context/windows-transfer/bootstrap-prepared-native.log` and
`.context/windows-transfer/bootstrap-prepared-final.log`. These tests use actual
temporary package preparation and migration receipts, with simulated scheduler
operations and Linux inspection. They are not installed-service acceptance.

`stoppedOwnership` now supplies the helper's registration guard with real
supervisor-journal and daemon SQLite leases. It validates native private-path
permissions, pins existing directory/file identities across retries, and holds
both locks through independent process-exit proof and the guarded mutation.
Missing, aliased, hard-linked or replaced ownership files fail closed; acquisition
does not provision files or change permissions. Partial acquisition, proof failure
and mutation failure release the acquired locks. The guard never opens or rewrites
the update journal itself. Use it only beneath installer-trusted paths; concurrent
same-account/admin path mutation is outside the private-control trust boundary.

This is a reusable guard, not production activation. Trusted provisioning must
still bind exact installation paths and an independent launcher/supervisor/daemon
exit check, including orphan children. A live child may release both locks before
exiting. Bootstrap migration callbacks must continue acquiring their own locks,
rather than being nested inside this guard. Linux private-path validation remains
unsupported pending native ACL acceptance.

All 12 focused lease/guard/Windows-adapter checks pass on Mac and Windows,
including a separate child that releases both locks but remains alive until an
explicit exit. The Mac daemon build and isolated Windows typecheck pass. Logs:
`.context/stopped-ownership-mac.log` and
`.context/windows-transfer/stopped-ownership-native.log`. These checks use
temporary journals and child processes; they do not exercise installed services
or establish production process discovery. No installed services were changed.

The helper's start retry now reconciles registration and launch separately. A
crash after registering a service no longer causes a retry to skip its launch.
Forward and rollback regressions reproduced that failure before the fix at
`3299535a`; all nine replacement-control checks pass on each OS, plus the Mac
daemon build and isolated Windows helper typecheck. Logs:
`.context/replacement-start-mac.log` and
`.context/windows-transfer/replacement-start-native.log`.

The Windows replacement adapter now binds the registration primitive to the
helper's start/detach/replace/restore operations. Registration holds the supplied
stopped-ownership guard through prepared-receipt validation, then releases it
before launch so the supervisor can acquire its own locks. Matching registered
retries reconcile launch; a stopped task must reprove process ownership before
launch, while an already-running retry remains idempotent. Foreign registrations
and changed prepared receipts fail closed. Migration callbacks still acquire
their own ownership locks.

Five Windows adapter/registration checks pass, including native helper start
recovery after registration without launch, running retries, stopped-task detach
and restoration/launch of the previous synthetic program. Six Mac checks pass
with the native Windows case skipped, plus the Mac daemon build and isolated
Windows helper typecheck. Logs: `.context/windows-replacement-mac.log` and
`.context/windows-transfer/windows-replacement-native.log`. Native tasks are real;
migration receipts and process-ownership callbacks are fixtures. Production still
needs trusted callback provisioning, concrete process-exit proof, bootstrap
receipt integration and installed-account acceptance.

Windows Task Scheduler registration now has a native primitive that verifies the
current account SID and complete normalized task definition, including actions,
triggers and settings. It creates only an absent task, refuses a different
registration, and refuses removal while queued or running. Register/detach require
caller-held stopped ownership; the caller must prove supervisor/launcher exit and
hold the supervisor/daemon locks. Starting a task acknowledges the scheduler
request only, not authenticated service readiness. The primitive is not yet wired
to production replacement or helper activation. Same-account/admin concurrent
edits remain outside its isolation boundary. The API uses Microsoft's
[create-only task registration](https://learn.microsoft.com/en-us/windows/win32/api/taskschd/nf-taskschd-itaskfolder-registertaskdefinition).

At `571651dd`, three Windows checks passed, including real task registration and
launch of both candidate and previous synthetic programs, running/foreign-task refusal and
restoration of the previous registration. Paths include Unicode, spaces and
apostrophes. The isolated Windows helper typecheck passes. Four Mac registration
and definition checks pass (the native Windows case is skipped), plus the Mac
daemon build. Logs: `.context/windows-transfer/windows-registration-native.log`
and `.context/windows-registration-mac.log`. Early native runs exposed BOM/account
normalization and a fixture-directory ACL that allowed the SSH session but not
the interactive account; the fixture now uses the existing account-owned private
directory helper. Both stranded acceptance tasks were verified and removed.
These tests use uniquely named temporary tasks and synthetic Node programs, not
the installed daemon, real account migration or an end-to-end unattended upgrade.

The follow-up branch has durable helper coordination, authenticated discovery,
rollback, detached Linux bootstrap migration and completed-intent replay
protection through `f24bbc7c`. Authenticated supervisor shutdown now extends the
opt-in control endpoint. It reserves shutdown before drain, rejects cancellation
while shutdown owns the transition, and commits shutdown after attempting the
signed acknowledgement. Failed preparation requires explicit cancellation of the
same owner before another shutdown request. A replayed older cancellation cannot
clear that reservation. Ordinary production startup still leaves control disabled.

A `stopping` reply acknowledges acceptance only, not process exit or permission to
replace a service. The helper must independently prove both process exit and
released ownership. Lost replies never resume admission. Shutdown preserves the
durable handover owner for the replacement supervisor.

The replacement helper now sends authenticated graceful shutdown after drain,
then independently waits for supervisor/launcher exit and released ownership
before unregistering. Both forward replacement and rollback use this boundary.
After helper restart, an already-stopped supervisor can be detached without a
stale control descriptor. Lost shutdown acknowledgements are resolved only by
live exit proof; changed registration or held ownership prevents mutation.
Native adapters must recheck identity and stopped ownership at unregister time.

The helper/shutdown/rollback/archive suite passed 23 Mac checks; the seven
integration checks also pass after correcting fixture cleanup order. Windows
passes all seven integration checks and the isolated helper typecheck. Its real
supervisor-process detach check also passed. The Mac daemon build passes. OS
service registration was simulated in that suite. Logs: `.context/replacement-shutdown-mac.log`,
`.context/replacement-shutdown-mac-corrected.log` and
`.context/windows-transfer/replacement-shutdown-corrected.log`. The earlier
Windows run in `.context/windows-transfer/replacement-shutdown-native.log`
passed the real-process check but failed two cleanup hooks; its stranded test
process was stopped and the affected suite rerun after fixing publisher closure.

At `52d80f83`, the Mac regression suite passed 31 checks across shutdown, control, lifetime,
discovery and replacement control. Windows passed 22 shutdown/control/lifetime
checks. Both include a separate supervisor process that waits for a simulated
work barrier, exits cleanly after an authenticated request and releases its lock.
The Mac daemon build and isolated Windows helper typecheck pass. Logs:
`.context/handover-shutdown-mac-final.log` and
`.context/windows-transfer/handover-shutdown-native.log`. These tests do not
exercise installed OS service registration or actual AI work.

Next, provision trusted Windows migration/receipt callbacks, bind the ownership
guard to concrete process-exit proof, implement the remaining native adapters,
wire trusted helper activation, then test installed-account preservation. The
current Windows launcher waits on a Node child; task
termination alone is not proof that child exited. Native replacement must prove
both supervisor and daemon ownership are free before changing definitions.
Linux migration has fixture coverage but still needs native systemd acceptance.
Production feed/enrollment and physical reboot/mixed-device checks remain open.

### Earlier implementation evidence

At `f24bbc7c`, completed-helper archival preserves terminal receipts while
allowing a new immutable request for the same installation. Old UUIDs can only
read their receipts; they cannot execute or clear a newer transaction. Archival
and slot release are atomic, and a schema-2 marker makes older readers fail
closed. Receipts are retained as replay protection. All 14 helper/control/archive
tests passed per OS, including failed storage and repeated upgrades, plus the
Mac daemon build and isolated Windows helper typecheck. Logs:
`.context/replacement-archive-suite-mac.log` and
`.context/windows-transfer/replacement-archive-native.log`. OS service operations
were simulated; installed-service safety was not established.

PR [#658](https://github.com/opencore-x/lucidity/pull/658) is merged into `dev`
at `3fe156a3`. Follow-up native checks and desktop Store-updater isolation are in
[#662](https://github.com/opencore-x/lucidity/pull/662), based on integrated
candidate `a8b70e37`. The stopped-service migration adapters exist for Mac,
Windows and detached Linux units; native Linux acceptance and unattended
toolchain delivery remain open.

The update service now exposes an in-process supervisor handover boundary.
A UUID owns preparation and cancellation: preparation blocks new polls and
authenticated enrollment/Doctor mutations, aborts downloads, waits for any
activation, drains active work and proves child exit under the installation
transaction. Duplicate preparation shares its receipt; failed drain/exit keeps
ownership and never authorizes replacement. There is no automatic resume timer.
Cancellation rechecks signed policy through the normal boot/update path; a failed
fetch returns to ordinary retry behavior with cached restrictions. The latest
cancel result can be replayed without cancelling a newer owner.

Handover ownership is now persisted in the existing SQLite journal before
preparation changes admission. A restarted supervisor stays parked and must prove
child exit again; the saved UUID is not a successful drain receipt. Shutdown keeps
the owner. Explicit cancellation removes it durably before signed-policy recovery
can resume work, so a crash after that cancellation may recover normally. A failed
journal write cannot authorize preparation or cancellation. Older strict journal
readers reject a pending handover instead of starting through it; cancellation
removes the temporary field entirely. A future replacement helper must use a
supervisor that understands this state and still needs its own durable service
replacement/rollback receipts. The Windows x64 Desktop updater publishes
owner-only local handover after verifying its installed bundle and running task.
Standalone and other platform integrations still require separate activation.

The helper transport is implemented separately in `handoverControl.ts`. An
explicit caller can start an ephemeral IPv4 loopback server and hand its secret
descriptor to a helper through inherited IPC or verified owner-only storage.
Each server generates a new key and instance. HMAC-authenticated commands and
replies bind the operation, owner UUID, instance and fresh request challenge;
request/reply domains differ, replay tracking is bounded, and expired requests
are rejected. Operations are prepare, cancel and optional graceful shutdown. Older servers
reject shutdown; they do not infer support from a descriptor. Replies remain pending
until the underlying operation settles; requests do not wait for an AI turn.
Transport loss, deadlines and server closure never cancel handover ownership.
Clients reject unsigned, mismatched or replayed receipts. Ordinary production
startup does not start this server: installer-established parent trust, explicit
helper activation and durable OS replacement recovery remain required. This
primitive does not enable unattended delivery.

`privateControlPath.ts` now provisions a dedicated `handover-control` leaf below
an installer-trusted parent. Mac validation checks ownership, mode bits and
extended ACLs; Windows inspects native DACLs, requires a protected leaf and current
account access, and rejects grants to other identities. Windows Administrators
ownership is accepted because elevated processes may create files with that owner;
SYSTEM/Administrators grants are accepted only on the trusted parent. Existing
permissions are never repaired implicitly. Links, linked ancestors, extra hard
links, wrong path kinds and unsupported platforms fail closed. This does not
establish trust in arbitrary parent ancestry or isolate another process running
as the same OS account (or a privileged administrator).

Seven native permission tests pass on both Mac and Windows, including Mac ACL
read access despite mode `0600`, Windows inherited/public ACLs and dangling
junctions. Windows SSH temporary directories did not satisfy the parent contract;
tests now explicitly provision their newly created parent to model installer
permissions. No installed directory permissions were changed. Logs are
`.context/private-control-mac.log` and
`.context/windows-transfer/private-control-native.log`. Descriptor publication
and discovery are covered below; production helper activation remains separate.

`handoverDiscovery.ts` publishes a descriptor only after verifying an empty
staging file's native permissions, then fsyncs and
renames it. An OS-released publisher lease prevents concurrent listeners; existing
lease/descriptor files must pass the private-path check before use. Discovery is
read-only, bounded and schema-checked, with opened-file identity checks. A stale
file after a publisher crash is only a locator: a fresh authenticated server reply
is still required. Closing removes only that publisher's descriptor and never
cancels durable handover or pending work. Interrupted private staging files are
not automatically swept.

The Mac daemon build, 99 combined recovery checks and an additional shutdown
regression passed (100 distinct checks; the six lifecycle tests also passed
separately). Logs are `.context/handover-discovery-mac-final.log` and
`.context/handover-discovery-lifecycle.log`. On native Windows, all 23 permission,
authentication and discovery tests passed, including publisher process death,
lease reacquisition and rejection of stale credentials. The isolated helper modules
also passed TypeScript checking with the repository configuration and installed
dependencies. Logs are `.context/windows-transfer/discovery-native.log` and
`.context/windows-transfer/discovery-typecheck.log`. This Windows run tests the
transferred helper modules; it is not a fresh full-daemon build or packaged-provider
run. Neither discovery nor the permissions primitive enables the production
runner, installs a replacement service or proves installed-account acceptance.

`replacementHelper.ts` adds a separate-process coordination boundary with a
private SQLite intent/phase record and an OS-released helper lock. The immutable
request digest cannot be replaced by a competing request. Each verified effect
advances one durable phase; a lost reply retries that same idempotent boundary.
Three tests pass on Mac and Windows, covering every forward boundary, concurrent
helpers, reopen and shutdown. The Mac build and isolated Windows helper typecheck
pass. Native stop/register/start adapters still need to implement the driver's
identity and drain postconditions before production activation. This coordinator
alone does not replace an OS service.

Explicit rollback now persists its direction before any rollback effect. It
revalidates detachment, restores only through the driver's conditional old/new
receipt check, starts and verifies the previous supervisor, then resumes it.
Forward execution is forbidden after rollback starts. Rollback under the old
handover is rejected once resume may have run, including a lost resume reply;
that case needs a fresh handover. Seven helper tests pass on each native OS,
including actual helper process death after a replacement/restore effect but
before its phase receipt. These effects use disposable fixtures, not OS services.
The Mac build and isolated Windows typecheck pass. Logs are
`.context/replacement-rollback-mac.log` and
`.context/windows-transfer/replacement-rollback-native.log`.

`replacementControl.ts` binds this coordinator to authenticated discovery and
handover commands. It discovers fresh credentials and rechecks service identity
for each prepare/cancel boundary. Replacement and restoration require absent
service registration plus free process ownership; verification parks the new
supervisor before resuming admission. Three additional integration tests pass on
both Mac and Windows, with real control endpoints and simulated OS operations,
covering forward replacement, rollback, missing credentials, foreign registration
and held ownership. The Mac daemon build and isolated Windows typecheck pass.
Logs are `.context/replacement-control-mac.log` and
`.context/windows-transfer/replacement-control-native.log`. Native operations
remain an explicit adapter contract, not implemented OS replacement. Production
activation, conditional native stop/register/start and installed-account
acceptance remain open. Completed-intent archival is described above.

The runner now exposes `enableHandoverControl()` as an explicit in-process API;
ordinary startup and bootstrap JSON cannot enable it. `serviceLifetime.ts`
coalesces concurrent publication and shutdown, closes a late-published endpoint
when shutdown races startup, and permits an explicit retry after publication
failure. Shutdown closes helper access before stopping the service and only
releases the journal after successful service shutdown. Cleanup failures still
attempt service shutdown; failed child shutdown keeps journal ownership.
Closing helper access does not cancel a durable handover.

The Mac daemon build and all 53 targeted service/lifetime tests pass, including
the SQLite journal remaining locked while active work drains and retaining the
handover owner after shutdown. Windows passes all seven lifecycle tests and the
isolated helper TypeScript check. Logs are `.context/service-lifetime-mac.log`
and `.context/windows-transfer/lifetime-native.log`. These Windows checks do not
include a fresh full runner build or installed-service acceptance. A trusted
installer/helper integration still needs to establish parent trust, invoke the
API and implement durable OS replacement/rollback recovery.

At `874f0c06`, daemon builds and all 87 control/recovery checks pass on Mac;
Windows passes those checks plus 16 migration/registration checks (103 total).
A separate helper process receives its descriptor through inherited IPC, waits
for active work behind an explicit completion barrier, proves daemon lease
release and cancels after journal/host/control-server recreation to boot a new
child. Forged and replayed replies, wrong owners, timeouts, bounded request bodies
and replay-cache saturation are covered. A pipelined cancellation regression
reproduced a stale prepared reply before the fix; cancellation now invalidates
preparation replies still being assembled. Logs are
`.context/handover-control-mac-final.log`,
`.context/windows-transfer/handover-control-final.log` and
`.context/handover-control-race-before.log`. These fixtures do not replace OS
services, refresh packaged-provider evidence or prove installed-account/reboot
acceptance. Production activation of descriptor discovery and an independent
replacement helper remains unwired.

Reports arriving during preparation are still rejected as unprocessed, but up to
256 distinct authenticated device/Doctor reports are retained in memory for
cancellation. Cancellation replays them before runtime selection, preserving
device constraints and repair requirements. Duplicate inputs share a slot;
conflicting repair IDs and overflow are rejected. Unbound reports are not retained,
and a changed/disconnected account binding or shutdown discards the retained input.
A supervisor replacement or crash still needs normal client replay; this is not
a durable receipt or an acknowledgement of repair completion.

Cold boot no longer turns the old runtime's initial readiness into a failed
repair before selecting a capable replacement. Cancellation also publishes a fresh
checking status before input replay, so a later device report cannot apply an old
current status to a newly retained repair. Both failure cases were reproduced by
regression tests before their respective fixes.

Clean source `0b17eaa9` passed daemon builds on both OSes, 75 journal/service/process/
supervisor checks on Mac and those 75 plus 16 migration/registration checks on
Windows. Coverage includes abrupt journal-writer exit, failed persistence,
recreated journal/host/service objects, a real IPC child, active work, lease release
and a different PID after explicit cancellation. The restart regression failed
before the fix. Logs are `.context/durable-handover-mac-final.log` and
`.context/windows-transfer/durable-handover.log`. These source-level checks
do not refresh the older packaged-provider acceptance evidence below.
Production is not connected to a helper or OS service replacement yet. The
helper still needs protected control provisioning, durable OS replacement recovery,
and native stop/register/start acceptance. No unattended delivery is enabled by
this API.

Standalone migration, development refresh and retention now share the strict Mac
service inspector: only exit code 113 with the exact label and user domain proves
absence. A completed migration can retry an unloaded managed registration using
its verified backup; failed retries preserve the completed boundary and never
restore an obsolete standalone service. A reappearing standalone definition is
preserved and requires inspection. At `030a51c9`, all 35 Mac migration/maintenance
checks passed (`.context/migration-maintenance-final.log`), along with a read-only
native launchctl absence check. Regression tests reproduced the retry failure and
the permissive inspection behavior before their fixes. The Windows checks above
exercise migration/file semantics and simulated inspection, not native launchd.

Windows automatic retention remains disabled until an owner-ACL implementation
can verify deletion targets. Native service tests now assert that this refusal
preserves every runtime slot and does not fail a successful activation or rollback;
they do not substitute POSIX ownership assumptions or enable Windows deletion.

Native Windows testing exposed a separate parent-exit bug: the daemon child was
terminated with its Node supervisor before its disconnect handler could drain
active work. Commit `21121c0e` gives the Windows child an independent process
lifetime while retaining inherited IPC and hiding its console. An explicit
work-completion barrier now proves that an orphan holds the real daemon lease,
rejects a replacement, drains and exits after the supervisor actually exits with
code 77. This regression failed before the fix and passes on both OSes; it uses
synthetic active work rather than a provider turn. See Node's
[detached child semantics](https://nodejs.org/api/child_process.html#optionsdetached).
The native test loader also now keeps `file:` URLs for `--import`, avoiding invalid
Windows drive-letter module URLs. Both daemon builds and all 50 focused tests
passed; the Windows rerun used clean source `01cee6c2`. Logs are `.context/handover-mac-final.log` and
`.context/windows-transfer/handover-final.log`. Task Scheduler shutdown/reboot,
installed-account behavior and physical UI acceptance are still separate gates.

A fresh managed archive from clean `01cee6c24ae05b35bc2d99292849ef0c7dacf9d6`
(tree `9acb72e9bb833d531be6113cecf43d9fa736e81c`, SHA-256
`de7d2848a498f0c07116d6ba935b4a9165ad8279052a976a9fa713e4a96d67de`)
passed Windows Codex queue continuation, supervisor IPC-loss drain, ordinary
replacement, broken-start rollback and cold journal recreation with receipt replay.
The command used `--active-ai --control-loss --cold-restart` and exited 0;
`.context/windows-transfer/managed-codex-01cee6c2.log` retains the result.
This packaged AI run disconnects IPC while the test parent remains alive;
actual parent exit is covered separately by the synthetic-work regression above.
The fixture removed its temporary account state afterward. The archive remains a
local candidate, with no production service activation or publication.

Native Windows cross-version bootstrap acceptance passed Node 22.17.0/npm
10.9.2 → Node 22.23.5/npm 10.9.9 → rollback, including real Task Scheduler
launches, exact UTF-16 task restoration and journal preservation. It uses a
synthetic supervisor and isolated state; see the detailed acceptance below.
The archived real daemon also passed active-shell drain, relay loss/reconnect,
replacement and broken-start rollback on Mac and Windows. Neither test proves
real provider/account/AI queue readiness. Commit `571d24ad` adds native Windows
coverage for the desktop's signed-capability recovery with a lost shell reply;
that focused test passed on both OSes.

Real Codex queue continuation, replacement and broken-start rollback now pass on
both Mac and Windows, including relay loss during active work and after replacement.
Claude queue/reconnect acceptance also passed on both machines; the later Windows
Claude cold-restart rerun needs fresh credentials. These are isolated-state checks,
detailed below. Next gates are production feed/trust and immutable client enrollment,
unattended runtime delivery, installed-account upgrades, reboot and physical
mixed-device acceptance.
An unsigned APPX conversion and embedded-file verification now pass on Windows;
Microsoft company verification, the assigned Store identity and installed-package
acceptance are still pending. Signed/notarized Mac and unsigned Windows desktop candidates are
recorded in [desktop distribution](desktop-distribution.md). No production daemon
was replaced or restarted by these checks. Avoid further large Mac builds while
disk space is constrained; use Windows for applicable native checks.

## Doctor capability recovery, 13 November 2026

Task #583 adds the first desktop `!command` recovery path. The encrypted outbox stores a versioned shell intent before capability preflight, with its original ID, account/computer identity, repository/worktree and conversation revision. It records the dispatch attempt before sending. Recovery reads an exact durable shell receipt, including commands outside the displayed history. A recorded command is never executed again. A dispatched command with no trustworthy receipt stays uncertain; this deliberately does not promise exactly-once completion across a crash between saving and spawning.

Doctor uses the existing independent updater connection, journal, catalog verifier, installer and supervisor. The relay supplies authenticated account/device/build identity. Clients can request the allowlisted shell capability, never a URL, version or shell repair command. Selection requires `shell-commands` and `shell-receipts` while retaining compatibility with enrolled devices and all existing release gates. Before committing a candidate, inherited IPC must prove the actual computer identity and live features. Both relay extensions and IPC metadata are explicitly negotiated so older strict-schema clients remain usable. Repair progress survives supervisor recreation; the command itself remains only in the encrypted client outbox and daemon receipt store.

Desktop progress distinguishes offline recovery, preparing and active-work drain, and reports missing published releases or an unsupported update connection. A built-renderer browser check submits `!git status`, observes all three routine progress messages, and verifies that no model request or manual retry prompt appears. It rechecks live capability, control ownership, workspace and revision before executing. The combined isolated acceptance uses a signed synthetic catalog and a fake runtime installer/host, then executes a real shell append after draining and deliberately loses its acknowledgement. The existing process-host/supervisor tests separately exercise real child replacement, interrupted activation and rollback. Neither establishes acceptance against a published release or native installed service.

`lucidity updates migrate CONFIG` transitions a stopped macOS standalone installation using the existing verified bootstrap and service installer; `CONFIG` must be the prepared `directory/bootstrap.json`. It saves the original service bytes and a resumable migration journal, proves the daemon lease is free, removes the competing login definition, and restores it only if both the managed service and its login definition are absent. Lost registration acknowledgement or a failed start with a registered definition leaves the transaction for reconciliation; it never stops a potentially active managed service or restores two competing login definitions. A loaded legacy service has no trusted drain contract, so migration requests that active work finish and its service be stopped first. The command does not provide unattended migration of a running legacy daemon. Ordinary installation now refuses a leftover standalone definition.

Remaining task #583 acceptance: real installed-service migration, the Linux migration adapter, a released catalog/bootstrap with Doctor support, and bounded AI diagnosis of unfamiliar failures. Mac/Windows adapter and isolated native results are recorded in the current checkpoint. Mobile has no `shellStart` submission adapter or shell-intent outbox in this checkout; mobile integration remains separate. The pinned supervisor cannot silently upgrade itself. Repair records are bounded at 256 per supervisor journal and currently require a future retention/migration policy; overflow fails closed. Tests and builds here do not authorize deployment, publication, service activation or replay of uncertain commands.

## Doctor archive confirmation, 14 November 2026

Desktop archive timeouts are reconciled with the exact repository/worktree state. An archived workspace update can confirm success before the original request times out. Otherwise Doctor makes up to five status checks with increasing delays, pauses offline, and resumes after reconnection. It never resends the archive command. Read failures remain quiet; an unresolved result keeps the worktree visible with a small pending status and prevents another archive attempt in that desktop session. Explicit archive rejection still surfaces its actionable message.

This is a deterministic desktop recovery policy, not an AI diagnosis or a service restart. Checks stop on completion, app close, or account/computer changes. Recovery state is session-local; reopening the app reads the daemon's saved worktree state rather than replaying an intent. Tests cover lost replies, delayed completion, bounded reads, cancellation and isolation from a newly selected computer.

## Doctor Activity recovery, 13 November 2026

Activity summary repair runs inside the daemon through the existing provider router and work-admission gate. It is a deterministic, tool-free recovery policy, independent of the shell-capability updater. It does not install software or restart services.

The overview record stores a safe problem code, repair ID, attempt reservation, retry deadline and original-history fingerprint. JSON/schema and source-validation failures receive a bounded corrective hint; transient provider connection failures and interrupted attempts also retry. There are at most two automatic retries after the initial attempt, delayed by 15 and 60 seconds. Provider authentication and allowance failures pause immediately after the existing router's fallback. Unknown failures pause. Explicit retries have a 60-second cooldown and do not reset the automatic budget. A successful update clears the incident.

Valid private checkpoints and the last published summary survive failure. Automatic recovery resumes the unfinished batch and refuses changed originals, cleared conversation revisions, forgotten history or inaccessible/archived workers. Startup restores unfinished repairs from SQLite and re-resolves their current scope, independently of an open UI. Active attempts reserve their budget before inference; shutdown cancels timers and preserves interrupted reservations. Older cause-less failures are classified as unknown and can recover on access only when an intact checkpoint avoids a full-history rebuild. Otherwise they stay paused for an explicit retry.

Desktop and mobile read safe recovery status without sending retry authorization. They stop progress reads after completion or pause, with one cooldown read to enable manual retry. Raw provider errors, generated output and prompts are never included in the recovery protocol. Schema validation checks structure and permitted source roles/IDs; it cannot independently verify the semantics of a model's summary.

Acceptance uses provider fixtures, fake-clock backoff tests, a reopened SQLite database, shared presentation tests and client regressions. Live provider/auth recovery and native mobile rendering require separate acceptance after installation; local tests do not authorize deployment or restarting the active daemon.

## Windows installation, 12 November 2026

Windows background installation now has a per-user Task Scheduler definition and a hidden PowerShell launcher for the managed supervisor. It runs at login with the current user's interactive token and least privilege, without a saved password, an idle/battery stop, or Task Scheduler's default time limit. The wrapper waits for Node, exits on a clean child shutdown, and retries a failed child after 60 seconds. Task Scheduler also declares retries for action-start failures; child crash recovery does not depend on Scheduler interpreting a process exit code as a failed task. The installer refuses an existing task or conflicting files and keeps the daemon/journal ownership checks. The task XML is written as UTF-16LE with a matching declaration and byte-order mark. The launcher uses an embedded UTF-16 command, with a readable copy retained beside its task definition, so a default Windows account does not need script-file execution enabled. It never changes PowerShell execution policy; organizational restrictions may still block execution. Logs go to the existing Lucidity logs directory. The PC must stay awake, online and logged in for phone control; locking the screen is supported in the intended design, while sign-out is not continuous background hosting.

On 13 November, a disposable native Windows 10 Pro x64 task passed launch, duplicate-start prevention, child exit-37 recovery after the 60-second wrapper delay and clean exit-0 completion. The test task was removed afterward. This does not verify login/reboot, wrapper-process failure, a real managed daemon update or terminal visibility; those remain acceptance gates. No production service or feed was enabled. Use `node scripts/check-windows-updater.mjs` on Windows after building the daemon to exercise an isolated scheduled task with a synthetic Node child. It uses a unique directory under the user's LocalAppData/LucidityAcceptance, because Windows OpenSSH temporary directories can have ACLs tied to the SSH logon session. It does not use the paired agent's credentials, catalog, queues or profile. Full installer, real-provider and Android acceptance remain separate. Automatic supervisor/runtime replacement remains pending as described below.

## Historical checkpoint, October 2026

The implementation is being handed off through `feat/daemon-update-acceptance`; task #524 records the final PR and merge references for resuming from a fresh `main` checkout. PR [#491](https://github.com/opencore-x/lucidity/pull/491) merged the ordinary 0.9.6 release preparation at `15d979b0`. Integration commit `30574d39` preserves current main and the update history. Review fix `4c3d9e38` allows automation cancellation while managed updates block new work. The independent control path, compatibility selection, work admission, bootstrap preparation, macOS/Linux service commands, package locks, local signing and phone progress banner are implemented. Automatic updates remain unavailable to installed users until the pending acceptance and production setup below are complete. Nothing was published, no service was restarted and no production signing/enrollment configuration was created.

Mandatory automatic updates remain the product decision, reconfirmed on 28 October: no opt-out or automatic-update toggle in phone Computer settings. An unchanged supported client may retain its compatible daemon; updated clients and server/API requirements determine when an update is required. The signed distribution stop mechanism is operational recovery, not a user setting.

Before deleting this checkout: the running `my.lucidity.daemon` launchd job still uses `~/Projects/opencore/lucidity/apps/daemon/dist/index.js`, verified with `launchctl print` on 28 October. Move that installation to a retained location in a separately authorized maintenance step and verify restart/pairing before removing the checkout. Untracked `.pnpm-store/` and `app.json` predate this work and remain untouched. Generated test archives are reproducible and are not required to resume implementation.

The authenticated `/api/computer-updates` WebSocket has its own bounded protocol and lifetime. The API binds account/device identity, restricts supervisors to the paired computer's API credential, filters each phone's compatibility state, replays live device reports after supervisor reconnect and clears stale status on disconnect. The supervisor reconnects with fresh credentials and publishes progress independently of the managed AI child. Phones can only report an immutable release ID, never an installation URL or executable command. Credential revocation and account deletion close these connections.

Managed AI connections advertise `managedUpdates: 1`. New work requires live supervisor status for that exact computer, device and release, with the negotiated protocol matching the running daemon. An older supported iPad may work while a newer incompatible phone is blocked. Stop, approvals, steering and recovery pulls remain available for active work. Unmanaged development launches retain existing behavior. The mobile connection is scoped to one signed-in account and foreground lifetime, refreshes credentials on reconnect, discards old callbacks and never queues AI commands. Both connections use the same immutable release identity. `EXPO_PUBLIC_IOS_COMPUTER_RELEASE_ID` and `EXPO_PUBLIC_ANDROID_COMPUTER_RELEASE_ID` must be assigned by release automation and declared in the signed catalog before enrollment. Unconfigured/development builds observe status without inventing a release identity; they cannot start work against a managed computer.

Development refreshes also use authenticated relay readiness probes. The probe callback does not imply managed updates: `updateReadiness.managed` is true only for a launch controlled by the update supervisor. Room integration tests exercise both launch modes through readiness, presence refresh and reconnect so development builds can load work without weakening managed-release admission.

The phone reuses the existing native connecting/archive status banner on Code and displays the same indicator across the other tabs. Download, drain, restart and verification are visible; routine checks stay quiet. Connection loss during an update displays uncertainty instead of completion. Retired devices receive an app-update message. The isolated native preview is `apps/mobile/scripts/update-preview`; it uses synthetic status and does not connect to a real computer.

Managed startup now attaches IPC before configuration and recovery, keeps work paused, waits for initialization and authenticated relay readiness, then requires explicit supervisor resume. The relay responds to a connection-specific probe only after daemon authentication; a socket opening is insufficient. Phone-originated probe/ready frames are not forwarded, including binary frames. Resume checks that the relay is currently ready. Supervisor loss closes admission immediately, drains active work, waits for initialization if needed, then performs cleanup and releases ownership. Ordinary launches keep their existing startup behavior.

The standalone `dist/updateService.js /absolute/path/to/bootstrap.json` entry composes the journal, prepared runtime lookup, installer, process host and serialized poll loop. It expects a trusted local bootstrap configuration and an already prepared initial runtime slot; it is not an installer. Configuration declares schema 1, absolute `directory` and `npmCli`, `channel`, public HTTPS `feedUrl`, a `keys` map of Ed25519 public PEM keys, the initial `release` artifact, and optional `pollSeconds` (default 3600, range 30–86400). See [catalog checks](../infra/daemon-updates/README.md#catalog-checks) for the polling schedule and triggers. Signing private keys are rejected. Data lives under `directory`: `journal/`, `runtimes/` and atomically replaced `status.json`. The diagnostic status file is not phone transport. A fixed public feed is bounded to 128 KiB and 30 seconds, with redirects and credentials disabled. No real bootstrap configuration or OS service was installed.

Polling retains cached mandatory restrictions on fetch/signature failure, coalesces simultaneous checks, and revalidates staged candidates. A mandatory minimum closes new admission immediately while download and active work finish in parallel. Routine recommendations download while the current daemon continues working, then drain before replacement. Shutdown aborts preparation and awaits any activation before draining and proving child exit. Dead or incompletely started children enter the existing recovery path on the next poll. The runner resolves only bootstrap/signed catalog declarations and validates prepared receipts before launch.

Post-integration validation on Node 22.17.0: 335 focused tests pass (14 shared, 199 daemon/work-source, 20 API relay and 102 mobile/queue/history), plus six npm archive/lock tests. The API cancellation regression fails before the review fix and the 20 API checks pass afterward. Daemon/API/mobile type checks, shared/database compilation and all npm package builds pass. Focused mobile lint has zero errors and 18 warnings. The ordinary 0.9.6 archive passes a fresh local CLI/provider/MCP installation check and has no managed-update marker. The actual managed archive installs through the strict isolated installer. Local and temporary-global npm checks pass on macOS arm64, covering CLI/imports, speech helper, both MCP entrypoints, vendored libraries, provider binaries and the Codex app-server transport. The 0.9.6 archive also exercises the packaged update-command import graph; earlier global and managed-archive checks used the 0.9.5 candidate. Workflow lint and native plist syntax checks pass.

`npm run verify:managed` uses the archive's own updater, installer, journal and real daemon entry point to prepare three synthetic versions, replace the first with the second and roll back after the third fails startup. It verifies relay authentication/readiness, failed-version quarantine, state-file preservation and child exit. It runs with isolated configuration, a local relay and work permanently paused, so it neither contacts providers nor proves historical released-client/state compatibility. This check passed on macOS arm64 (Node 22.17.0) and, on 28 October, emulated Linux x64 in Docker Desktop (Node 24.22.1). The workflow has a check-only `managed=true` path for Windows, macOS and Linux, but that hosted matrix has not run because CI is unavailable.

Earlier unchanged integration checks passed: 20 API relay tests and 67 mobile transport/room/notice tests, shared/API compilation and mobile types. Mobile source lint has zero errors and 156 existing warnings; new update files pass focused lint cleanly. The iOS 26.5 simulator preview covers daemon-offline progress, connection loss, failure, light/dark and accessibility-large text. Full tab placement, Android native rendering, hosted-relay deployment and physical-phone acceptance remain outstanding. The new relay endpoint and managed admission must ship before managed installations depend on them.

CI is unavailable, confirmed on 28 October. Continue acceptance locally with the existing scripts; a branch push is not a testing prerequisite. Validate native service installation/shutdown and real enrolled clients before assigning production release identities or enabling distribution. Windows background service installation is implemented above but needs native acceptance; automatic replacement of the pinned supervisor is still unimplemented. The implementation task remains pending for a later session; merging code is not rollout acceptance.

The normal `pnpm` launcher still fails because `@pnpm/exe.darwin-arm64` is absent from the lockfile. `tar@7.5.19` was already resolved in the workspace lock; it is now a direct daemon dependency, with only three importer lines added to the lockfile and no dependency-version changes. Local validation linked that already-installed copy. Frozen-install validation remains blocked by the launcher. Reproduce tests with `node --import tsx --test --test-concurrency=1 src/updates/*.test.ts` from `apps/daemon`; installer tests can take `TEST_NPM_CLI` pointing at an installed `npm-cli.js`. The latest full run explicitly used `~/.nvm/versions/node/v22.17.0/bin/node` because shell launchers sometimes selected Node 24. Shared checks use `node --import tsx --test src/daemonUpdates.test.ts src/releaseCompatibility.test.ts src/computer.test.ts` from `packages/shared`. Build with `npm run build --prefix apps/daemon`; type checking uses `node ../../node_modules/typescript/bin/tsc --noEmit` from `apps/daemon`.

## Decisions and rationale

Coordinated updates supersede the initial blanket follow-latest policy. An unchanged supported phone build may keep its current daemon. A newer client connecting raises the computer's target to a declared compatible release; the updater then finishes independently of whether the phone stays open, without recurring permission dialogs. Server/API minimums and withdrawals can require an update independently. Mandatory updates include feature requirements and changed or broken APIs, not just security fixes. Download while work runs, finish active work, pause starting queued work, restart, and reconnect. Ordinary updates must not kill a coding operation. Development checkouts are not managed release installations.

Versions are independent: phone, daemon and API numbers do not need to match. A release policy declares a supported daemon minimum and withdrawn versions. Either condition blocks new computer work even when a rollout targets a small cohort. A client-specific incompatibility blocks that client's computer work while an older compatible iPad may continue before activation. Core phone features and unsent drafts should remain available through eventual UI integration. Automatic downgrades are prohibited; withdraw a bad release and publish a higher repair version. Local rollback to a previously installed version is a separate recovery operation, and an incompatible rollback remains blocked from accepting work.

`packages/shared/src/releaseCompatibility.ts` defines the version-2 catalog: immutable mobile release IDs (including native-build/OTA distinctions), generation, platform, supported protocols, minimum/recommended daemon and explicit support status; daemon artifacts declare client/server protocols and features. Selection chooses the lowest eligible release meeting the highest recommendation and every enrolled supported client's requirements, subject to runtime, platform, state and quarantine gates. No compatible candidate means an explicit conflict, never silently breaking a supported device. The live managed connection now enforces the negotiated protocol against the running daemon; catalog declarations still require actual released-client fixtures before production enrollment.

The journal persists authenticated device/release observations independently of socket lifetime. Reconnect, sleep and an older report cannot clear a newer requirement. The highest signed catalog generation for each stable device ID replaces that device's obsolete observation. Late older reports cannot lower it, cross-platform ID reuse is rejected, and other sleeping devices remain enrolled. Existing journals compact obsolete same-device observations when opened. This supersedes the initial retain-all-builds policy; reinstalling with a new installation ID still creates a separate device requirement. No age-based support window was chosen: a signed catalog explicitly sets `supported: false` to retire a mobile release. Published declarations cannot be rewritten or omitted in subsequent catalogs; retire mobile releases or withdraw daemon versions explicitly. The current bounded catalog/journal schemas will need a deliberate migration before their retention limits are reached.

The shared work gate now tracks room requests, durable queued execution, local chat, scheduled/manual automations, voice transcription plus its action, invocation claims/delivery, detached coding, provider health probes, repo refreshes and archive-on-merge. Durable turns and recordings stay queued during a pause and wake on resume. Local HTTP requests waiting for a lane receive a retryable error instead of starting; legacy room requests already admitted without durable queue support finish before draining completes. Cancellation, approvals, steering and recovery pulls may finish active work while the gate is draining; after it drains they are blocked too. Nested work inherits admission only while its parent remains active, and independently started descendants remain counted until completion. Paused room rejection bypasses the turn ledger so it cannot overwrite an existing acceptance receipt.

Use a small update control protocol independently of the AI protocol. The initial protocol and status schema are in `packages/shared/src/daemonUpdates.ts`. Its independent relay transport survives daemon restarts and incompatible AI versions; `computer_hello` only marks managed admission. The phone shows an indicator at the top, reusing the existing connecting-to-Mac-mini and archiving-worktree status presentation, with quiet progress and actionable failures. The native UI and foreground mobile transport are implemented; real enrolled-client acceptance remains pending. The first bootstrap installation is manual for existing testers.

The release envelope signs the exact base64-decoded JSON bytes with Ed25519. Bootstrap installations supply trusted public keys; downloaded metadata cannot supply its own trust anchor. Verify channel, expiry, monotonically increasing sequence and content digest. A reused sequence with different content is rejected. Persist the last accepted checkpoint and policy before acting; invalid, expired or unavailable metadata must not clear a previously known compatibility block. Verification uses Node's [Ed25519 signature API](https://nodejs.org/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback).

Internal, beta and stable are separate release-policy channels. Artifact versions use numeric `major.minor.patch`; beta distribution is a channel, not a prerelease string. Stable computer-ID hashing produces consistent rollout cohorts without publishing IDs. Server or client incompatibility overrides cohort gating, so expand and validate a release before requiring it. A recommendation above a still-compatible installed version respects cohort gating. Version-2 `distributionPaused` stops even required installations without clearing known compatibility blocks. Legacy version-1 `release: null` remains its stop switch, but legacy metadata cannot authorize routine phone-triggered upgrades. Once a journal accepts version 2 it rejects a return to version 1.

Archive downloads are limited to the exact public `@opencorelabs/lucidity` npm URL, with redirects disabled, a bounded byte count, timeout and SHA-512 verification. Partial or corrupt downloads never replace the verified file. `updates/installer.ts` extracts with pinned node-tar, rejecting links, traversal, duplicate/colliding names, local config and oversized expansion. Before invoking npm it validates package identity, entry points, `lucidityUpdate: { protocol: 1, stateEpoch }` and a version-3 `npm-shrinkwrap.json` inside the signed archive. Registry dependencies require public npm tarball URLs and SHA-512 integrity; local links must target included vendor packages. Installation uses a private staging directory, clean npm config, disabled lifecycle scripts, `npm ci` and dependency-tree validation, followed by a versioned runtime slot and receipt. Existing installations are retained; only an empty interrupted reservation may be reclaimed. The packager now generates and explicitly includes the shrinkwrap. Ordinary packages remain unmanaged; `pack:npm -- --managed` adds the contract and writes a separate candidate under `dist/npm-managed/`. The workflow rejects managed candidates with `publish=true`. Previously published packages remain ineligible. See npm's [published shrinkwrap contract](https://docs.npmjs.com/cli/v11/configuring-npm/npm-shrinkwrap-json/) and [clean-install behavior](https://docs.npmjs.com/cli/v11/commands/npm-ci/).

An equal `stateEpoch` declares that the old and new versions can read each other's persisted data. A changed epoch blocks automatic installation until a migration and recovery strategy exists. An executable rollback cannot undo incompatible SQLite/config migrations. Release checks must enforce the declaration with previous-version fixtures; the field by itself is a publisher assertion, not proof.

`apps/daemon/src/updates/journal.ts` holds installation ownership with an OS-released SQLite lock, and persists the accepted policy/checkpoint, selected and previous versions, pending transition, and failed-version quarantine in a separate FULL-synchronous WAL database. A crash before activation discards staging; a crash during activation requests rollback. Failure of rollback requires manual recovery rather than an endless retry loop. The supervisor must confirm process death before selecting a different version, and verify version-specific process and relay readiness before recording success. The journal does not provide those process operations or validate a readiness assertion by itself. A downloaded or prepared artifact must match the still-current policy again immediately before activation.

`updates/supervisor.ts` now performs those transitions through `ProcessRuntimeHost`. The local IPC contract carries a per-launch token, version and request IDs, independently of the remote AI protocol. A child starts paused. Draining closes admissions synchronously and waits for registered work; timeout does not authorize killing it. Process replacement waits for actual exit and an ownership-lock check. If the supervisor dies, the bridge closes admission and finishes active work before exiting; a replacement supervisor refuses to run beside that orphan. Failed candidate startup restores the previous runtime while preserving compatibility blocks. Unknown process death leaves a recoverable journal state; failed fallback startup records manual recovery. Once a new version is committed healthy, a lost resume receipt never triggers rollback because the child may already have accepted work. The bridge is wired through `updates/managedLifecycle.ts` into the actual daemon entry point; its local IPC and child relay readiness probe are not the independent phone/API update transport. Node documents [fork IPC and process lifecycle events](https://nodejs.org/api/child_process.html).

## Bootstrap and release tooling

`lucidity updates setup CONFIG` connects verified preparation to guided browser pairing and an explicit background-startup action. A failed service install keeps account configuration and leaves the setup page available for retry; reopening setup can resume that step without pairing again. The browser cannot supply paths or commands. Successful registration closes setup without starting a second foreground daemon. This is available only through a managed package; ordinary/source setup retains its foreground behavior. Desktop payload integration is described below; production payload preparation and supervisor/runtime migration remain release work. The 13 November checks exercised authenticated local HTTP requests and an isolated rendered failure/retry/success flow with a synthetic installer callback, not a real service or production enrollment.

`lucidity updates prepare CONFIG` verifies the signed version-2 catalog, downloads and prepares the declared initial runtime, then revalidates current policy before atomically writing `directory/bootstrap.json`. Retrying an already prepared configuration also fetches and verifies current policy; offline, expired, forged, paused or withdrawn catalogs cannot approve setup. Ownership locks prevent concurrent preparation; different existing configurations are preserved. Preparation starts no services. `updates install` accepts only this prepared configuration, requires existing pairing, refuses an active daemon/updater and writes a separate user service. Immediately before registration it checks runtime compatibility and fresh signed policy while holding the journal and daemon locks, and refuses a journal that already advanced or needs recovery. `updates run` supports foreground supervision, including Windows; `updates status` reads the last saved diagnostic. Source/unmanaged packages cannot prepare, install or run managed updates. See [the npm runbook](../npm/README.md) for commands and inputs.

Service installation is implemented for macOS launchd, Windows per-user Task Scheduler and Linux user systemd. It uses a new updater identity and refuses to replace a different service definition. On macOS the legacy agent must first be stopped after active work finishes, then transitioned with `updates migrate` as described above. Service configuration gives the supervisor a shutdown grace period and avoids forcibly killing draining child processes: macOS uses `AbandonProcessGroup`; Linux uses `KillMode=mixed` and `SendSIGKILL=no`. These definitions have pure tests and macOS plist syntax validation, but native service lifecycle acceptance is still required. No service was registered or started during this work. See [launchd jobs](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) and [systemd process shutdown](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html).

The service pins its supervisor to a verified runtime, which must be retained. Routine daemon replacement does not replace this supervisor, Node or npm. An explicit stopped-service bootstrap migration is implemented for macOS and Windows below; unattended supervisor replacement and the Linux service adapter remain open.

### Explicit supervisor and toolchain migration

Managed packages expose `updates upgrade-bootstrap REQUEST` and
`updates rollback-bootstrap RECEIPT`. Adapters accept macOS and Windows.
Run the upgrade with the replacement Node executable, using an independently
provisioned, trusted Node/npm distribution. The signed daemon catalog does not
authenticate a Node download or select executable paths. Node/npm distribution,
native signing and unattended delivery still belong to installer/release work.

`REQUEST` is a private JSON file with `schema: 1`, `currentConfig` (the absolute
configuration path used by the installed service), `previousNode` (the exact Node
path in that service) and `candidate` (a complete `UpdateBootstrapSchema` object).
The candidate keeps the same directory, feed, trust keys and channel. It can
select a newer signed daemon artifact as supervisor and a new absolute `npmCli`.
The replacement Node and npm versions cannot decrease. Protocol/state-epoch
changes are rejected; both current and rollback daemon declarations must support
the replacement Node. These checks do not prove native dependency compatibility.

Finish active work and unload the old managed LaunchAgent first. The command
does not stop it for you and rejects a loaded job, a held supervisor/daemon lock,
a pending update or an unexpected service definition. It stages the approved
supervisor from its complete platform archive, refreshes signed policy again, saves an
immutable configuration plus rollback receipt, and atomically replaces only the
unloaded plist. The original bootstrap and runtime stay available. The returned
configuration lives under `bootstrap-upgrades/<digest>/bootstrap.json`.

On Windows, finish/drain work and shut down the supervisor cleanly before
unregistering its per-user `Lucidity-Updater-<SID>` task. Do not use forced task
termination to interrupt active work. The migration requires both the task
registration and running instances to be absent, including hidden instances;
disabled or Ready tasks are insufficient. Scheduler inspection errors fail
closed. It uses the same journal/daemon locks as Mac and replaces the original
`directory/windows-updater.xml` atomically, preserving its UTF-16LE BOM. The XML
embeds the new launcher; the original `windows-updater.ps1` is only a historical
readable copy and is never executed by the task. Inspect the encoded command in
the XML or the exact definitions in the receipt for the current launcher.

After reviewing the receipt, register that XML with Task Scheduler without an
overwrite flag, start the task and verify authenticated readiness. Registration
and start are explicit operator actions, not performed by the migration command.
If registration succeeded but its acknowledgement was lost, inspect the task
rather than re-registering or overwriting it. Windows rollback also requires
clean shutdown and unregistration, restores the exact original XML bytes, and
leaves re-registration to the operator. Initial setup and legacy standalone
migration are separate operations; this adapter upgrades an existing managed
installation only.

Example with operator-reviewed paths (not a command to run against this checkout):

```sh
/trusted/new-node /trusted/managed-package/bin/lucidity.js updates upgrade-bootstrap /private/upgrade-request.json
```

No service is started by this command. After reviewing the returned receipt,
load the updated plist with the normal launchd bootstrap operation and verify
authenticated readiness before calling the migration healthy. Do not run
`updates install` on the returned configuration: that command is for initial
installation, not replacement of an existing journal.

If native acceptance fails, finish/drain any admitted work and unload the
replacement before `updates rollback-bootstrap /absolute/receipt.json`. Rollback
checks that the old Node can still run the journal's current and previous daemon
versions, then restores the exact old plist. It does not rewind the journal,
replay checkpoint, enrollment, pairing or work. A changed service/configuration
or unresolved daemon transaction blocks rollback for explicit recovery. A lost
reply or interruption before the plist swap can be retried with the same request.
Saved receipts protect both supervisor slots from runtime retention. Receipt
cleanup is manual; more than 64 migration directories blocks retention for review.

Local tests use synthetic signed releases, real locked npm preparation, a copied
Node binary and a separate npm entry to exercise executable/configuration changes.
They cover retry, receipt/config tampering, active locks, pending updates,
withdrawal during preparation and state-preserving rollback. They do not load an
OS service, prove an upgrade between different Node/npm versions, or establish
native Windows migration or real provider/native-module readiness. Windows
adapter tests cover fail-closed inspection, registered/running tasks, embedded
replacement paths and UTF-16 migration/retry/rollback with exact byte restoration.
These are local tests, not Task Scheduler execution. Keep the runtime
upgrade checklist open until those checks and unattended delivery are complete.

`npm run sign:updates` signs local version-2 catalogs only after checking trusted key identity, exact archive bytes/SHA-512, sequence advancement, immutable predecessor declarations and current validity. The first sequence must be 1; subsequent catalogs require an authentic predecessor, even if its validity window has expired. Output files cannot overwrite existing files. Private signing keys stay outside the checkout and installed configuration. The command neither creates production keys nor uploads metadata. Artifact hashes bind bytes; real compatibility still requires behavioral acceptance.

## Remaining integration and release work

Linux bootstrap migration now accepts an explicitly detached definition at
`<managed-directory>/linux-updater.service`. It refuses remaining definitions or
links under `~/.config/systemd/user` and requires exact absent responses for both
`lucidity-updater.service` and `lucidity-daemon.service`. The operator must finish
work, stop/disable the service, preserve its exact unit file at that detached path
and reload the user manager before migration. Upgrade and rollback modify only
the detached file; putting it back into systemd's search path, reloading and
starting it remain explicit steps after checking the result. Custom unit names
or custom search paths need separate integration. The guard uses systemd's
[documented unit states](https://www.freedesktop.org/software/systemd/man/257/org.freedesktop.systemd1.html).
Nine guard/definition checks and a real temporary-package upgrade/rollback test
pass on Mac with fixture systemd responses, preserving daemon journal fields.
This is implementation coverage, not native Linux service acceptance. Logs are
`.context/linux-bootstrap-mac.log` and `.context/linux-migration-acceptance.log`.

Initial service installation now uses the same fail-closed launchd and Task
Scheduler inspection as bootstrap migration, and repeats inspection after the
catalog refresh before registration. Linux requires an exact `not-found`,
inactive/dead unit response; stopped, masked or failed units require recovery.
Permission errors, unavailable service managers and incomplete inspection do not
mean absence. Eleven guard/registration tests and the daemon build pass. The
Linux response parser is fixture-tested; native systemd installation remains
unverified. The load-state properties follow the
[systemd unit interface](https://www.freedesktop.org/software/systemd/man/latest/org.freedesktop.systemd1.html).

- Run managed archive checks directly on available machines. The current Mac and Windows runs are recorded below. The Docker CLI is present on this Mac, but its daemon is unavailable and Docker Desktop was not found during this session; Windows WSL is also unavailable. Linux service lifecycle acceptance needs a systemd VM or test machine. Earlier container results below remain historical evidence only.
- Validate real installed-service start, restart, interruption and recovery on supported operating systems. Mac/Windows stopped-service supervisor migration exists; installed-account acceptance, Linux migration and unattended delivery remain open.
- Complete installed-provider acceptance after the isolated Codex/Claude checks below. Active-shell and provider runs cover drain/reconnect and durable receipt replay with synthetic versions. Windows Claude cold restart needs fresh credentials; uncertain-work recovery and real service/account upgrades remain separate acceptance gates.
- Assign immutable native/OTA release IDs through release automation and test actual support declarations using frozen released-client fixtures, including persisted-state compatibility. Validate full phone navigation, Android native status, account changes and reconnects against the hosted relay before enrollment.
- Integrate the local signing tool into the explicit publication workflow after acceptance. Provision signing keys, feed hosting, key rotation and release channel enrollment. The managed candidate workflow intentionally cannot publish.
- Ship the API control/readiness endpoint, then validate our own computers, testers and wider rollout. Implementation does not authorize publication, deployment or restarting the active user service.

## Supervisor IPC-loss regression

The new `--active-ai --control-loss --cold-restart` scenario exposed a process
ownership bookkeeping bug in the older `d4e7c7c5` archive on both Mac and Windows.
After inherited supervisor IPC was disconnected, the daemon finished its active
turn and exited, but `ProcessRuntimeHost` kept reporting a live child while
waiting for `close`. A separate Mac diagnostic observed `exit` code 0 and a free
daemon lease while `close` never arrived. The competing host remained blocked
throughout active work; the failure did not start overlapping daemons.

Commit `80c0a5de` observes process `exit` as well as `close`, retaining the latter
for launch failures that emit no exit event. The ownership-lock proof remains
mandatory. Late close/error events from a retired child cannot clear or reject
its replacement. All 25 process-host, supervisor and lifecycle tests passed, along
with the daemon build. Logs: `.context/process-exit-tests.log`,
`.context/process-exit-build.log` and `.context/diagnose-ipc-exit.log`.

The replacement archive was built from clean commit
`80c0a5de93c78d7f7662bd3d2544711fdbe0df1b`, tree
`b0f2ae9e5f1e247237b806e11ba85e4619a58a58`, SHA-256
`fa67a3ce537ce2b4cf76deac1c019e37b96d4df0e3a8b8743c9fbfe3c931f885`.
Real Codex IPC-loss, same-session continuation, update, failed-start rollback and
cold supervisor/journal recreation passed on macOS arm64 and Windows x64. Both
observed the disconnected daemon exit with code 0 before resuming the queued
turn in a new process. Both runs exited 0 and removed their disposable state and
credential copies. Logs:
`.context/managed-codex-control-loss-mac-80c0a5de.log` and
`.context/windows-transfer/managed-codex-control-loss-80c0a5de.log`.

The same candidate also passed Mac Claude `--active-ai --control-loss
--cold-restart`, including same-session continuation and replay after rollback.
The run exited 0 and its temporary access-only credential was removed. Log:
`.context/managed-claude-control-loss-mac-80c0a5de.log`.

Windows Claude's installed CLI reported `loggedIn: true`, but its access token
remained expired. A subsequent tool-free, nonpersistent request through the
installed native CLI failed with `OAuth session expired and could not be
refreshed`. This confirms a fresh Windows Claude sign-in is needed for the next
acceptance run; no copied refresh token was used. Logs:
`.context/windows-transfer/claude-auth-status.log` and
`.context/windows-transfer/claude-refresh-readiness.log`.

These checks inject IPC loss while the fixture parent remains alive. They do
not kill the OS supervisor, reboot the computer or replace an installed service.
The later ordinary update occurs after both AI turns complete; active-work update
drain remains covered by the separate checks below. The older frozen desktop
installers do not contain this new daemon candidate. Nothing was published.

## Real Codex queue acceptance checkpoint

Managed candidate `d4e7c7c5dee0fc723d40d537157d86c824e9e802`, tree
`d8a457ac19733315e484c03b6791a6f11914c7ca`, passed the opt-in `--active-ai`
check on native Windows x64 (Node 22.23.5) and macOS arm64 (Node 22.17.0).
Archive SHA-256:
`b04aa84824aa60714e4cf6cc83065070cb4bd22b8d4f486305eff44085419008`.
The archive was assembled from clean committed source and was not published.

The real Codex 0.160.0 first turn completed while the update drained. Its already
accepted follow-up resumed the same provider session after replacement. New work
was rejected during the switch; both durable completion receipts replayed with
the same text, session and sequence after replacement and deliberate broken-start
rollback. Successful fixtures and their temporary authentication copies were
removed after both runs exited 0. Logs:
`.context/windows-transfer/managed-ai-d4e7c7c5.log` and
`.context/managed-ai-mac-d4e7c7c5.log`.

The same archive also passed native Windows `--active-ai --connection-loss`:
the relay dropped during the first real AI turn and again after replacement.
Both turns completed in the same provider session, and saved receipts replayed
after reconnect and rollback without resubmitting the prompts. The run exited 0
and removed its fixture. Log:
`.context/windows-transfer/managed-ai-reconnect-d4e7c7c5.log`.
The same scenario also passed on macOS arm64, Node 22.17.0, with the same archive.
The process exited 0 and removed the successful fixture and temporary login copy.
Mac log: `.context/managed-ai-reconnect-mac-d4e7c7c5.log`.

The provider-selectable harness also passed Claude Agent SDK 0.3.287 on Windows
x64, Node 22.23.5, using that same archive. Authentication/model discovery,
first-turn drain, queued continuation in the same Claude session, both relay
disconnects and receipt replay after update/rollback passed. The run exited 0
and removed the fixture and copied `.credentials.json`. Log:
`.context/windows-transfer/managed-claude-reconnect-d4e7c7c5.log`.
The same Claude scenario now passes on macOS arm64 with an isolated credential
file sourced from the existing Keychain login. It also passes `--cold-restart`:
the fixture closes its journal and replaces all supervisor/host objects, then
starts the saved healthy runtime and replays both completion receipts unchanged.
Mac Codex passed this additional scenario too. The accepted catalog/client state,
failed-version exclusion and local marker survive the journal reopen. These are
process/journal restarts, not physical computer reboots or installed-account tests.
Logs: `.context/managed-claude-cold-restart-mac-d4e7c7c5.log` and
`.context/managed-ai-cold-restart-mac-d4e7c7c5.log`.
Windows Codex passed the same cold-restart scenario on Node 22.23.5 and removed
its successful fixture. Log:
`.context/windows-transfer/managed-codex-cold-restart-d4e7c7c5.log`.

A subsequent Windows Claude cold-restart attempt stopped at subscription
authentication before dispatching any AI prompt. Its original credential file
contained an expired access token; the failed fixture's credential copy was
confirmed removed. The earlier Windows Claude pass remains evidence only for
that run. Log: `.context/windows-transfer/managed-claude-cold-restart-d4e7c7c5.log`.

The existing opt-in `desktop-live.integration.ts` also passed with both Codex
and Claude on the Mac against checkout `ff34826b`. Each run verified three
requests and exactly three executions across mobile → desktop → mobile protocol
clients, including closing both clients during the first turn and recreating the
daemon/provider before continuing the same provider session. Logs:
`.context/desktop-live-{codex,claude}-ff34826b.log`. These are local socket clients
with isolated queue/history, not physical phone/desktop UI, historical released
client versions or production relay authorization acceptance.

The preceding archive failed the Windows continuation with a provider-readiness
error: restored work started before asynchronous provider discovery finished.
The fix keeps accepted work queued and cancellable during discovery, then uses
the normal availability guard for a completed failed check. All 41 room/queue
tests and the daemon build passed, including regressions for successful
discovery, cancellation while waiting and failed discovery.

These checks use disposable Git workspaces, an isolated provider home with an
existing authorized provider login, a local authenticated relay and synthetic
versions. They do not establish behavior of providers beyond those tested, uncertain-work recovery,
historical release compatibility, production
enrollment, real installed-account upgrades or reboot acceptance. See
[npm acceptance instructions](../npm/README.md#building-a-release).

## Acceptance without CI

The workflow delegates to ordinary scripts, so the checks can run locally. On macOS, the existing managed archive has passed `npm run verify:managed` and the local/global `verify:npm` checks. Next add a disposable launchd service with its own label, configuration and local relay, and verify start, restart, shutdown and orphan recovery without registering or replacing the live Lucidity service. A service-definition syntax check alone does not establish that behavior.

For Linux, run the same managed archive script inside Docker with only scripts, the public package manifest and candidate archive mounted read-only. Do not mount the checkout's credentials, home directory or live state. This exercises Linux npm installation, process ownership, authenticated readiness, replacement and rollback. A plain container does not establish user-systemd service behavior. Linux arm64 and Linux x64 are separate results; emulated x64 is recorded as emulated. Run the native service checks in a disposable systemd VM or Linux test machine when available.

Windows needs a Windows VM or machine for process/SQLite/file-lock behavior and the eventual background service integration. macOS mocks and a Linux container do not establish Windows support. The archive test can run there directly with Node and npm; CI is optional orchestration. The Windows PC now passes the active-shell runtime check below. This does not establish installed-service lifecycle acceptance for the same candidate.

Independent work can continue now: extend provider acceptance to connection loss and updater interruption; freeze actual client/state compatibility fixtures; and exercise the phone banner and mixed iPhone/iPad releases against a disposable local API/relay. Finish unattended supervisor delivery and real installed-account acceptance as separate changes. Production signing/feed setup, API deployment and tester bootstrap follow acceptance, not merely passing synthetic fixtures.

The first Docker run passed packaged startup, replacement and failed-start rollback on emulated Linux x64 with Node 24.22.1. Archive SHA-256: `c8c3088ba9aefb84ae67a961d104de34596fee4b77bd2359bca46fcb562750cc`. The container was removed after exit 0; no production credentials or state were mounted. This is runtime coverage only, with the same paused-work and synthetic-version limits as the macOS run. Node 22 Linux coverage remains unverified: its image pull stalled in Docker's credential helper and was stopped; the cached Node 24 image ran successfully.

Reproduce from the checkout with the same read-only inputs (the image tag may change, so record the actual Node version):

```sh
docker run --rm --platform linux/amd64 \
  --mount "type=bind,source=$PWD/scripts,target=/work/scripts,readonly" \
  --mount "type=bind,source=$PWD/npm/package.json,target=/work/npm/package.json,readonly" \
  --mount "type=bind,source=$PWD/dist/npm-managed,target=/work/dist/npm-managed,readonly" \
  --workdir /work \
  --env TEST_NPM_CLI=/usr/local/lib/node_modules/npm/bin/npm-cli.js \
  node:24-bookworm-slim node scripts/verify-managed-runtime.mjs
```


## Native active-shell acceptance, 22 November 2026

`npm run verify:managed -- --active-work` passed on macOS arm64 (Node 22.17.0)
and Windows x64 (Node 22.23.5). Both used managed archive SHA-256
`1ae95bbae98adef0351e76c2cf1d1926472f278d5234f00e7ca9745a53c7e12b`,
built from dev `1556305c` plus the runtime-link fix committed as `44bb07d3`.
The synthetic fixtures were 0.9.6, 0.9.7 and intentionally broken 0.9.8.

- A real shell command remains active while replacement waits for work to drain.
- A new command receives `daemon_updating` during the switch.
- The command's completed receipt survives replacement and failed-start rollback.
- Repeating its original ID returns the receipt without executing the command again.
- Isolated state and authenticated local-relay readiness survive both transitions;
  all test children stop and their temporary installations are removed.

The Windows run first exposed npm junctions pointing at their old staging paths.
Publication now validates every link and retargets absolute internal links before
moving the slot; escaping links remain rejected. Directory-link relocation,
containment and retention checks pass alongside the daemon build.

These are controlled shell commands, not real provider turns or queued AI work.
No production service, feed, enrollment or account was changed. Login/reboot,
updater interruption, installed supervisor migration, historical client/state
compatibility and a complete managed pilot remain open in Lucidity task #524.

### Packaged relay reconnect acceptance, 23 November 2026

`verify-managed-runtime.mjs ARCHIVE --active-work --connection-loss` passed on
Windows x64 (Node 22.23.5) and macOS arm64 (Node 22.17.0), using the same archived
candidate and SHA-256 above. The local relay drops the live WebSocket while a
shell command is active, then again after runtime replacement. The daemon
reconnects with an authenticated readiness probe; the active command retains its
running receipt and repeating its ID does not start another process. After
replacement and failed-start rollback, the saved completion receipt still
returns the original result without repeating the command. The existing drain,
closed-admission, state preservation and cleanup assertions also pass.

This covers controlled socket loss with an isolated local relay and real packaged
daemon code. It does not establish physical network loss, real AI queue recovery,
production relay readiness or acceptance of a newly built release. Transcripts:
`.context/managed-reconnect-windows.log` and `.context/managed-reconnect-mac.log`.

## Desktop onboarding integration, 22 November 2026

Desktop onboarding keeps the computer choice. A confirmed account with no paired
computer recommends **Set up this computer** and disables **Another computer**.
An offline paired computer remains selectable; unknown/disconnected presence is
shown as checking. This does not introduce multiple daemon hosts per account.
That future feature needs explicit task routing and pairing support before a
second host can be added without replacing the first.

The native setup action runs the managed `updates setup` flow above. Its input
comes exclusively from the packaged payload, never renderer-supplied paths,
commands or keys. It verifies the inventory and retains Node, npm and the setup
package in `~/.lucidity/desktop-bootstrap/<manifest-sha256>` before launching.
The desktop also retains the exact payload manifest and passes its directory and
SHA-256 in the bootstrap's optional `bundledRuntime` field. First setup copies
only inventoried daemon files into a staged managed runtime, verifies their
hashes, platform, release receipt and dependency lock, then publishes the slot
under the existing installation lease. It does not download the initial archive
or invoke npm. Missing or corrupt bundled files fail setup without falling back
to a download; a repaired payload can retry. Existing prepared installations are
preserved, and the signed catalog must approve the release before preparation
and again before writing the activation configuration.

The bundle is an initial runtime source, not the update feed. Later daemon updates
use a complete platform archive declared by the signed catalog. Bootstrap
configurations without `bundledRuntime` also require that complete archive;
managed setup never falls back to npm dependency installation. Pairing and
catalog approval still need connectivity; this does not provide offline setup.
The supervisor's runtime therefore survives desktop replacement. Pairing remains
in the existing daemon configuration; service-install failure can be retried.
An account switch or another paired host prevents launch. Child exit alone does
not complete onboarding: the local identity and authenticated relay must agree
and report readiness before repository setup becomes available.

`package:installer` accepts optional `LUCIDITY_DAEMON_SETUP_PAYLOAD` pointing at a
reviewed, platform-specific directory. Its `manifest.json` contains:

- `schema: 1`, `platform` (Node platform/architecture), `apiUrl` (the production API).
- `files`: relative regular-file paths mapped to SHA-256 hashes. Include `node`
  (`node.exe` on Windows), `lucidity/package.json`, `lucidity/bin/lucidity.js`, `lucidity/dist/index.js`,
  `npm/bin/npm-cli.js` and their complete runtime dependencies under `lucidity/`
  and `npm/`. Desktop runs `updates setup` through `lucidity/bin/lucidity.js`.
  The daemon entry `dist/index.js` requires an existing pairing. Materialize
  dependency links; symlinks are rejected.
- `bootstrap`: `channel`, HTTPS `feedUrl`, trusted Ed25519 public `keys`, and the
  exact initial `release` declaration accepted by `DaemonReleaseSchema`.
  Never include private signing keys or account credentials.

Staging copies only the verified inventory. The manifest digest participates in
the desktop release identity and artifact metadata. Post-signing verification
rejects any native signing change that invalidates those hashes. A real signed
payload still needs native packaging acceptance, including nested executable
signing; do not bypass a failed inventory check. Cross-platform unpacked
`package` artifacts do not currently embed this optional payload.

Without that payload, the UI explicitly reports setup unavailable. Production
feed, trust/enrollment configuration, a complete managed runtime payload, native
installation/login/reboot tests and supervisor/Node/npm migration remain open.
Unit and browser fixtures cover payload rejection, retained runtime, retry,
account changes and readiness gating; they do not establish a successful native
installation or authorize a live service restart.

### Assemble the desktop setup payload

Build shared and daemon first. From `apps/desktop`, run
`npm run prepare:daemon-setup -- CONFIG.json OUTPUT_DIRECTORY`.
The output's parent must exist and the output itself must not. This command only
assembles local, reviewed inputs; it does not download, pair, register a service,
sign a release or publish a feed. Keep input packages frozen during assembly.

The strict JSON configuration contains these fields:

- `metadata`: the manifest's `schema: 1`, target `platform`, `apiUrl` and
  `bootstrap` object described above, without `files`. Copy channel, feed URL,
  trusted public keys and release declaration from the reviewed bootstrap seed.
- `runtimeDirectory`: absolute path to the prepared managed release's `runtime`
  directory, including its installed dependencies, license, published shrinkwrap
  and `.lucidity-release.json` receipt. Use the existing verified runtime installer;
  do not point this at a source checkout or ordinary unmanaged npm installation.
- `npmDirectory`: absolute path to the matching installed npm distribution,
  including its dependencies and license.
- `nodeBinary` and `nodeLicense`: absolute paths from the reviewed Node
  distribution for that target. Preserve its upstream license in the payload.

The assembler checks the managed package/lock and exact release receipt,
materializes dependency links only inside their own source root, and rejects
link cycles, credentials, private key paths, case collisions and special files.
Generated `node_modules/.bin` command shims and npm's local `.npmrc` are omitted;
setup invokes npm through the retained Node executable. Copying uses at most eight
workers and waits for all in-flight writes before failure cleanup. Existing output
is never overwritten. A failed
assembly removes only its newly created output; a process interruption can leave
an incomplete directory that must be inspected before retrying. The manifest is
written last, so an incomplete copy cannot be consumed by installer staging.

The command returns the manifest SHA-256, file count and byte count after the
normal desktop payload verifier passes. Identical input bytes produce an
identical manifest. Set `LUCIDITY_DAEMON_SETUP_PAYLOAD` to this directory for
`package:installer`. `node-LICENSE` is included in the verified inventory.

Assembly does not authenticate a locally modified prepared directory or prove
Node architecture, dependency behavior, catalog approval or native signing.
Use reviewed inputs and test the copied Node/npm and managed entry on each target;
then perform signed installer and installed-service acceptance. Finish any nested
native signing before generating the inventory; post-sign verification still
rejects changed bytes. Production trust/feed, enrollment and real installation
remain separate checklist gates.

On 22 November, assembly passed on macOS arm64 using the existing managed
acceptance archive `1ae95bbae98adef0351e76c2cf1d1926472f278d5234f00e7ca9745a53c7e12b`.
All 16,898 files verified (780,732,555 uncompressed bytes); the copied Node
22.17.0 and npm 10.9.2 ran, and the copied updater module imported successfully.
The synthetic feed/key were not published or enrolled. This checks assembly of
that prior archive, not a new release, Windows execution, signing or service
installation. The payload's size still needs consideration during installer
acceptance. Local logs and the manifest digest are in `.context/payload-preparation/`.

On 25 November, the bundled bootstrap path passed 43 daemon/bootstrap/installer
checks, nine desktop setup/assembly checks, daemon build and desktop typecheck on
the Mac mini. The earlier complete arm64 payload also copied into a temporary
managed slot with downloads disabled; no installed service was started. Its
780,732,555 inventoried bytes include 332,972,398 for the Codex platform package,
227,827,704 for the Claude platform package, 110,604,016 for Node and 12,451,072
for npm. These are uncompressed inputs, not a final installer size. Native signing,
production catalog approval, real account installation and reboot/upgrade
acceptance remain unverified for this change.

### Windows service guard acceptance

On 22 November 2026, `scripts/check-windows-updater.mjs` from `f4358514`
passed on the Windows test computer using Node 22.23.5. The test copied only
the built service modules, Zod and the test script into a separate acceptance
directory. Its unique per-user task launched, rejected a duplicate start,
restarted the fixture once after exit 37, and finished normally after exit 0.
The migration guard rejected both registered/idle and running tasks, then
accepted the absent task after the fixture unregistered itself. No installed
Lucidity task or application was changed.

This is native Task Scheduler and guard coverage, not a real daemon upgrade,
Node/npm cross-version migration, reboot, login, UI visibility or rollback test.
Those checks remain open. The local transcript is
`.context/windows-transfer/updater-native-f4358514.log`.

### Mac and Windows cross-version bootstrap acceptance

On 23 November 2026, `apps/daemon/scripts/check-bootstrap-toolchain.mjs` passed
on native Windows x64 with Node 22.17.0/npm 10.9.2 and Node 22.23.5/npm 10.9.9.
It launched synthetic signed supervisor releases through a unique Task Scheduler
task before migration, after migration and after rollback. It checked registered
task rejection, idempotent migration/rollback, exact UTF-16 XML restoration,
journal/replay-checkpoint preservation and an unchanged synthetic identity/work
marker. The task and fixture directory were removed after success. The existing
16 bootstrap tests also passed on that Windows machine.

The same harness now also passes on native macOS arm64 using Node 22.17.0/npm
10.9.2 → Node 24.9.0/npm 11.6.0 → rollback. It uses a unique LaunchAgent, reuses
the production loaded-job guard, and verifies exact UTF-8 plist restoration.
A loaded but idle job still blocks migration. Unknown launchctl errors fail
closed; only exit 113 naming the exact missing service and user domain counts
as absent. The five Mac/Windows guard tests and daemon build passed.

The first Mac run timed out because launchd reports a clean KeepAlive fixture
as `spawn scheduled`, rather than `not running`. Inspection confirmed no PID
and exit code zero; the test job was unloaded and its diagnostics retained. The
harness now recognizes that idle state while still requiring no PID and a zero
exit. The revised harness passed again on Windows with the versions above.

Build the daemon, then run on macOS or Windows with four absolute paths:

```sh
node apps/daemon/scripts/check-bootstrap-toolchain.mjs OLD_NODE OLD_NPM_CLI NEW_NODE NEW_NPM_CLI
```

Both toolchains must already be provisioned and have different Node and npm
versions. The test creates files under macOS temporary storage or Windows
LocalAppData/LucidityAcceptance and registers a unique acceptance service, never
the installed Lucidity service. Failed
fixtures retain diagnostics; a task that has not exited normally is not forcibly
terminated. The local transcript is
`.context/bootstrap-native/windows-toolchain.log`; subsequent cross-platform
receipts are `mac-toolchain-final.log` and `windows-toolchain-cross-platform.log`
in the same directory.

This verifies explicit stopped-service toolchain migration with synthetic
packages. Real account/provider/queue preservation, unattended toolchain delivery,
reboot and production installer upgrades remain separate acceptance gates.


### Complete daemon update archives, 25 November 2026

Managed updates now fetch one complete archive for the current OS/CPU. The signed
release's `runtimeArchives` maps each declared platform to an exact HTTPS URL,
SHA-512 and compressed byte count. There are no redirects, URL credentials or
npm registry downloads. The original top-level npm artifact fields remain source
provenance for historical declarations and the optional headless npm channel;
the managed installer does not fetch that source archive. Development refreshes
and release assembly still use npm on the build machine.

The installer verifies the download, checks all archive paths before extraction,
rejects links/private configuration, validates the platform/version marker and
required locked dependencies, then publishes the complete slot atomically. A
missing platform archive, failed download or incomplete package leaves the
existing runtime in place and does not run npm. Normal work draining, readiness
checks and rollback remain separate from staging. Node and npm stay in the
retained bootstrap; daemon-only updates do not replace that toolchain.

To prepare fresh inputs, first build the managed source with
`npm run pack:npm -- --managed`. On each target build machine, run its intended
bundled Node against `apps/daemon/scripts/prepare-release-build.mjs CONFIG.json
ABSOLUTE_BUILD_DIRECTORY/installations`. Create the dedicated build directory
first. The input is `{archive, release, npmCli}`: an absolute local
source archive, its exact source release declaration (before `runtimeArchives`),
and the absolute npm CLI from that Node distribution. The command checks the
archive size/integrity and managed contract, resolves the published lock with
scripts disabled, and keeps its candidate in a separate development store. It
does not enroll a client, start a daemon or change a managed installation.
Only build machines contact npm. Keep the emitted exact `release` and `cwd`;
pass them as `metadata.bootstrap.release` and `runtimeDirectory` to
`apps/desktop/scripts/prepare-daemon-setup.ts`, together with reviewed public
trust/feed metadata and that Node/npm distribution. Never copy a private signing
key into a payload. Do not use a declaration for an already published version
with different source bytes.

Build the daemon, then run `node apps/daemon/scripts/pack-runtime.mjs CONFIG.json
ABSOLUTE_OUTPUT.tgz` on each target OS/CPU. The JSON input contains `bundle`
(`directory` and `manifestSha256` from a verified desktop setup payload), `release`
(the exact payload release), and `archiveUrl` (the planned direct download URL,
printed by `node scripts/daemon-archives/plan.mjs VERSION`).
The command verifies and copies the payload's daemon/dependencies, excludes the
bootstrap Node/npm, and creates an exclusive archive plus its platform, byte
count and integrity on stdout. It neither downloads nor publishes anything.
Finish nested binary signing before assembling the input payload. Save each
command's JSON result, which includes its source release declaration. Run
`node apps/daemon/scripts/assemble-release.mjs CONFIG.json OUTPUT_DIRECTORY`
with `{release, sourceArchive, runtimes}`: the original release declaration,
absolute source archive path, and the array of packing results. The assembler
requires exactly the declared platform matrix and matching source declarations,
copies and hashes all archives, and writes `release.json` and `artifacts.json`
for the catalog signer. Existing outputs are preserved; failed copies are
removed. It does not sign or publish a candidate, and a complete matrix does
not substitute for native acceptance.

For each original setup payload, run from `apps/desktop`:
`node --import tsx scripts/finalize-daemon-setup.ts CONFIG.json OUTPUT_DIRECTORY`.
The input is `{bundle: {directory, manifestSha256}, release}`, using the completed
release declaration. This verifies and copies the original payload, changes only
the release receipt and inventory, and verifies the result. The final manifest
digest identifies the installer payload. Node, npm and all daemon/dependency
bytes remain unchanged. This removes manual receipt editing and refuses source
version, protocol or trust changes. Every declared platform must have an archive;
published declarations cannot be changed in place.

The catalog signer's artifact-path map accepts the original `VERSION` entry and
requires `VERSION:PLATFORM` for each newly declared complete runtime archive.
It streams and verifies every file before signing. For a new agent hosted on
`downloads.lucidity.build` it also requires a passed "Verify daemon archives" run
for those exact files. Old supervisors that reject
the added catalog field need the new installer/bootstrap before using this feed;
do not replace an active legacy feed without a migration release.

Production archive hosting and signed-catalog publication are not configured by
this change. The chosen host must serve the exact artifact without redirection
and be reachable through the company's approved network. This removes npm
registry dependency on client computers; it does not prove that a corporate
firewall permits the update host, Lucidity relay or provider connections.

Local validation: 72 focused shared/daemon checks pass, plus shared and daemon
builds and the desktop typecheck. The retained arm64 payload packed to 249,765,850
compressed bytes and installed into an isolated slot through one simulated
archive response with an unavailable npm CLI. Both provider executables were
present afterward; no service was started. This proves packaging/extraction of
those retained inputs, not a new signed installer, public download, corporate
proxy traversal, Windows execution or real-account upgrade.

### Archive hosting and retention

Agent versions released after Desktop 0.7.0 are hosted on Cloudflare R2 and only
the newest four versions keep their files. Catalogs stay on the API server. The
publishing, verification, retirement and cleanup commands are in the
[direct download runbook](../infra/daemon-updates/README.md#runtime-archives-on-r2).

What this means for installed copies:

- A Desktop entry with `supported: false` gets `update_app`. The app shows
  "Update Lucidity Build on this device to continue." and the relay refuses new
  work to a managed computer until it is updated. Stopping, approving and
  steering work already running still go through. Setting the entry back to
  `supported: true` undoes it.
- Setup from an old installer whose agent file is gone uses the bundled copy, as
  long as the catalog still lists the version (`bootstrap.integration.ts`).
- Rollback starts the previous install kept on the computer and downloads nothing.
- Updaters from 0.10.0 on accept the R2 address. Versions 0.10.0 to 0.17.0 make
  one attempt with a 10 minute limit and cannot resume. From 0.17.1 they resume by
  Range and refuse a content encoding (`downloadHosting.test.ts` covers the
  current downloader against a local server that answers like R2).

### Mac payload signing before release assembly

From `apps/desktop`, run `node --import tsx scripts/sign-daemon-setup.ts CONFIG.json
OUTPUT_DIRECTORY` on macOS. Inputs are the reviewed `bundle` directory/digest,
the full Developer ID Application `identity`, its ten-character `team`, and an
`entitlements` map from native payload paths to absolute reviewed plist paths.
Node requires an explicit entitlement file. The bundled Claude Code executable
keeps the entitlements and signature from Anthropic’s published binary.
Debugger attachment (`com.apple.security.get-task-allow`) is refused. Do not copy
development entitlements into distribution inputs without review.

Check the [Intel Node signing settings and fresh setup test](desktop-distribution.md#test-a-fresh-mac-setup-before-publishing)
before choosing the plist. Run the signed Node probe on each architecture
before packing its runtime archive.

The tool verifies and copies the original payload and identifies Mach-O executables
and libraries by their headers. It preserves the pinned `claude` executable at
the exact Darwin SDK package paths and verifies its Anthropic Developer ID and
code identifier. It signs the other native files with the Lucidity Developer ID,
then verifies hardened runtime and secure timestamps before sealing the inventory.
The original input is preserved and failed output is removed. Pack
runtime archives from this signed result, assemble the platform matrix, then
finalize the installer payload. Signing after finalization is refused because it
would invalidate the archive declaration.

Set `LUCIDITY_MAC_TEAM_ID` (or `APPLE_TEAM_ID`) when packaging a distribution
installer with `LUCIDITY_DAEMON_SETUP_PAYLOAD`. The packager verifies every native
payload signature in the finalized tree before compression. The existing
Developer ID and upstream Claude signatures stay in the original executable
bytes inside the archive. The app seals the archive and manifest hashes in its
integrity-checked main bundle. Packaging verifies the included archive against
those original hashes and its file inventory after app signing. The app keeps
its normal signing and notarization requirements.
This follows Apple's [nested code signing order](https://developer.apple.com/documentation/xcode/using-the-latest-code-signature-format)
and [distribution signing guidance](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac/).

### Pack the desktop installer resource

The finalized Windows or Mac installer carries `daemon-setup/manifest.json`
and `daemon-setup/runtime.tgz`. The platform-neutral format also supports
Linux runtime inputs once a Linux installer ships. The build logs compare the
original file count and total file bytes with the archive bytes. Compare the
final DMG, ZIP or NSIS size separately since those formats already compress
their contents.

An isolated Intel Mac fixture with Node, npm and a synthetic daemon measured
2,418 runtime files and 126,927,024 loose bytes. The compressed archive was
41,852,288 bytes before counting the small manifest. The extracted Node and
synthetic executable ran, and the synthetic executable retained its ad-hoc
signature. These figures describe the runtime resource, not a complete signed
installer.

Desktop setup status reads the small inventory without opening the archive.
Explicit local setup verifies and expands the bytes into a private staging
directory on the retained filesystem. It promotes the slot only after all
entries and bootstrap metadata are ready. Retrying reuses a complete verified
slot. The retained Node/npm and daemon inventory keep their existing layout
and seed contract so desktop upgrades do not invalidate a managed installation.
The bundled first setup needs no separate daemon download. The managed service
and its later update archives keep their existing lifecycle, and standalone
npm installation is unchanged.

Local acceptance on 25 November signed all 36 Mach-O files in a copy of the
retained Apple Silicon payload. Developer ID/team, hardened-runtime/timestamp
and final inventory checks passed. Signed Node loaded native PTY and SQLite;
the npm and provider version probes are recorded in
`.context/mac-payload-signing/`. This is signing/smoke coverage of the retained
older runtime with fixture feed/trust, not a fresh notarized installer or
installed-account acceptance.
