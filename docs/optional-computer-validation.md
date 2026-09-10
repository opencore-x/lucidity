# Optional computer: implementation and acceptance

Prepared 2026-09-10. This feature is source work for a draft PR; it has not activated
an installed service, applied a production migration, or released a phone update.

## Behavior

Onboarding offers **Use Lucidity now** and **Connect a computer**. Tasks, projects,
collaboration, and journal storage continue through the hosted API. Skipping computer
setup suppresses the computer-offline toast across core screens. Hosted API network
failures remain separate from computer presence and provider health; core editing is
not universally offline-capable.

The connection screen and composers distinguish unknown pairing, never paired,
paired but offline (name/last seen), provider sign-in/allowance problems, ready, and
feature/permission incompatibility. Model discovery checks subscription login, but
reports allowance as unknown. Only successful inference establishes recent available
allowance. Neither discovery nor inference guarantees future allowance.

Computer identity is an installation UUID in `~/.lucidity/computer-id`. The API stores
the latest computer per authenticated account in `computers`; reconnecting the same
UUID preserves its pairing date, and another UUID replaces that account's current
computer. Heartbeats refresh last seen at most once per minute. Provider health and
capabilities are live metadata, not persisted authorization. The phone caches identity
and redacted model choices per account without treating cached health as ready.

Text and image drafts persist per account and conversation. An unavailable feature
keeps the draft editable. A paired offline computer permits an explicit **Queue for
this computer** action: a visible saved draft with cancellation. It requires manual
review and Send after reconnection; it never runs in the background. Changing computers
requires clearing that queue marker before sending. Existing in-session queues remain
visible and cancellable; recovery after a failed or uncertain turn does not automatically
advance them. Existing conversations keep their provider even after defaults change.

Fresh execution requests require live advertised capability and permission checks on
both phone and daemon. A daemon acceptance receipt is recorded before AI/clone work;
a duplicate request ID replays existing output instead of executing again while its
log is retained (24 hours by default). Reconnection only pulls output, approvals and
terminal events. It does not resend the original prompt. A missing/unfinished log
produces an explicit error, and the user can choose to resend. The durable receipt is
not an unbounded deduplication database; callers must never reuse expired request IDs.

A second phone joins as an observer. It receives live/buffered output and can retrieve
saved output or inspect settings; the relay refuses new work and approval decisions
until **Use here** transfers control. Observed turns do not become local resumable
provider sessions. After an observer disconnects, local partial output remains; it
receives retained relay frames on reconnect, but this change does not implement a
cross-device transcript/history service. The future desktop app still shares the
same service and does not add a second scheduler or provider engine.

## Compatibility and release order

1. Apply additive migration `0033_powerful_selene.sql`, then deploy the API. Failed
   identity lookups display unknown rather than falsely claiming never paired.
2. Release the service carrying protocol `1`, per-request feature names, permissions,
   and structured health. Old phones ignore the extra hello/presence/receipt fields.
3. Release the phone. It does not require identical app/service version numbers.
   Missing flags block only the requested feature; unknown protocol majors or legacy
   services without capability metadata require a computer update for AI controls.
   Saved output and hosted core data stay accessible.

The npm package `@opencorelabs/lucidity@0.1.0` is published and requires Node.js 22+.
Public registry metadata was checked on 2026-09-10. That existing artifact does **not**
contain this PR's new protocol. Its publication and 400 package checks were reported
by the publishing owner; this feature did not republish or modify packaging. Release
testing must verify that a later packaged service includes this contract before
shipping the corresponding phone update.

This feature prepares **0.2.0** for the mobile, daemon and runtime workspace
packages. The mobile package version is the single source for Expo's visible
version and the Settings fallback; new iOS and Android binaries therefore display
0.2.0. Build numbers still come from the release commit count, with separate
`IOS_BUILD_NUMBER` and `ANDROID_VERSION_CODE` overrides for repeat uploads. Check
the latest accepted store build before uploading and use a higher override if
needed. Run prebuild before creating a new binary; an existing archive retains its
original version. Changing the source does not update an installed test build.

The separately owned npm packaging should release `@opencorelabs/lucidity@0.2.0`
after integrating this branch and validating the archive. Its public package
manifest is separate from the daemon workspace manifest; bumping the latter does
not change `lucidity --version` in the published 0.1.0 CLI. The test-platform/EAS
setup currently lives on `feat/ipad-sidebar` and must be integrated before building
from that release configuration. Protocol `1` and exact provider dependency pins
are independent of this product version and remain unchanged.

## Validation evidence

Use the pinned package manager: `corepack pnpm` (10.28.1).

- All 692 local tests and repository typechecks pass. The API socket fixtures exercise real
  local WebSockets with injected authentication and an account-scoped computer store.
- Runtime pin verification passes: Claude SDK 0.3.267 / bundled runtime 2.1.267;
  Codex 0.153.4 and all 33 generated protocol types. No inference is needed for this.
- Repository lint passes (0 errors, 90 warnings); existing React Compiler and native hook
  warnings remain. Lint success does not establish native interaction correctness.
- The 0.2.0 follow-up passes 144 runtime and 126 mobile tests, mobile typechecking
  and lint, and runtime/daemon builds. Development and production Expo configs
  resolve 0.2.0; introspection confirms the iOS version, and the built runtime's
  Codex initialization reads 0.2.0 from its package manifest.
- iOS and Android Expo exports pass independently, producing Hermes bundles. The
  additional `--platform all` attempt reached web static rendering and failed in
  SecureStore (`setValueWithKeyAsync is not a function`); web is outside this native
  feature acceptance. Export does not exercise native screens.
- Real Postgres authorization/migration tests pass locally against a dedicated
  Postgres 16 database (133 API tests), as well as in CI on the previous head.
  The computer store test covers account isolation and pairing-date upsert.

Native checks used an iPhone 17 Pro Max simulator (iOS 26.5) and an Android API 36.1
emulator. The iOS Debug app was rebuilt with Xcode; the existing Android debug native
shell loaded this branch's Metro bundle. The daemon was rebuilt from this worktree.
An isolated real API, migrated Postgres database, and built daemon room client ran on
loopback. Clerk hooks were replaced only in a temporary Metro fixture with a seeded
API-key account. Providers were synthetic; no subscription inference or scheduled
jobs ran. This validates native UI and transport behavior, not production sign-in or
real provider authentication. Temporary Metro overrides are excluded from the PR.

| Acceptance case | Native evidence | Remaining coverage |
| --- | --- | --- |
| Setup skipped / never paired | Both welcome screens and skip action; Android unpaired Send offers editing/details and records no execution | Fresh production Clerk account |
| Paired but asleep | Android name/last seen; both platforms retain drafts across process restart; explicit queue prompt on both; Android queue/cancel/reconnect records zero execution | iOS queue marker persistence after a settled disk write; image drafts and physical backgrounding |
| Provider attention | iOS synthetic Claude login and exhausted allowance preserve draft; Android provider/model/High effort selection persists across restart; unknown allowance is stated explicitly | Real login expiry/quota and packaged provider binaries |
| Ready, compatibility and model controls | Explicit native sends through the built daemon; Android Claude/Codex catalog and effort selection; synthetic legacy service shows Computer update required | Full iOS settings interaction matrix |
| Approval and active-turn reconnect | Real socket drop exposed and fixed lost approval controls; Android approval returned, was accepted once, and produced a durable completion; interrupted stream recovery checked on both platforms | OS suspension and killed-process active-turn recovery |
| Multiple clients | Both devices display output; observer Send and approval rejected; explicit Use here transfers control | Two physical devices and packaged service |
| Core data with computer offline | Project/task/journal records created through the real API; project/task/journal read on both native platforms without a computer; iOS task status changed to Completed and verified in Postgres | Full native create/edit/delete and collaboration matrix; speech capture |

The native run found and fixed three recovery issues: a pending approval was hidden
after its already-seen frame was skipped on reconnect; observed work could be treated
as the local composer's active turn after takeover; and the reply animation could
stop during interruption and leave recovered text visually blank. Pull now
republishes only live pending approvals with a fresh sequence, local composer/steering
controls exclude observed turns, and text animation restarts on resumed streaming
while interrupted/settled replies display their saved text immediately. The approval
regression test verifies resolution prevents an approval from being republished.
The empty chat hint now reflects availability.

## Remaining native and release limitations

`check-android` reports 28 routes with direct SwiftUI imports, versus 29 at the base
`99048c6d`. These are source-audit warnings requiring route-specific acceptance:
Metro already maps untwinned SwiftUI imports to React Native shims on Android.
They do not by themselves prove a native crash. The connection screen, provider
sheet, chat, project/task reading and journal were exercised on Android. Android computer settings exposes
connection/provider controls; the full iOS service configuration form is not ported.

Full native core CRUD is not claimed. An iOS project composer send attempt entered
the voice flow, and the journal correction route did not expose its text editor in
the simulator accessibility tree. Android task-row and journal long-press attempts
did not open their editors. These existing core interactions need separate
visual/gesture verification; API CRUD and authorization passing do not establish
native usability. Native speech capture, image attachments, physical-device
backgrounding, older separately installed service versions, and complete phone
network loss remain release checks.

The published npm 0.1.0 service predates this protocol. Production activation still
requires the additive API migration/deploy, a service release containing this branch,
and a compatible phone build, in that order. This work did not restart the installed
production daemon, publish a package, merge the draft PR, or deploy production.
