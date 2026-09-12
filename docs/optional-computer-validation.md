# Optional computer: implementation and acceptance

Prepared 2026-09-10; integrated native acceptance updated 2026-09-11. This change
has not activated an installed service, applied a production migration, or released
a phone update.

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
0.2.0. EAS cloud builds use remote build numbers with automatic increments.
Local Xcode/Gradle builds use the release commit count, with separate
`IOS_BUILD_NUMBER` and `ANDROID_VERSION_CODE` overrides for repeat uploads. Check
the latest accepted store build before uploading and use a higher override if
needed. Run prebuild before creating a new binary; an existing archive retains its
original version. Changing the source does not update an installed test build.

The separately owned npm packaging should release `@opencorelabs/lucidity@0.2.0`
after integrating this branch and validating the archive. Its public package
manifest is separate from the daemon workspace manifest; bumping the latter does
not change `lucidity --version` in the published 0.1.0 CLI. The test-platform/EAS
setup and iPad navigation from PR #319 are now integrated with this branch, with
all original commits preserved. Protocol `1` and exact provider dependency pins
are independent of this product version and remain unchanged.

## Validation evidence

### Initial optional-computer transport run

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

## Integrated native acceptance — 2026-09-11

The combined PR #319 / #323 code was rebuilt as **0.2.0 (1173)** for iOS and
Android, then loaded the final JavaScript changes from Metro. Xcode simulator and
Gradle debug builds both passed. The iPhone 17 Pro Max (iOS 26.5) and Android API
36.1 emulator completed the app's actual email/password and verification-code
screens using a temporary account in the configured Clerk development instance.
No Clerk hooks were bypassed in this run. All app requests used an isolated real
API and migrated Postgres database on loopback, with no computer connected.

- Both platforms created projects and tasks, loaded the saved records, and changed
  task completion. iOS edited a task title and project name, then deleted a project
  and verified its tasks were removed. Android edited a task title, deleted the
  task, renamed its project, and exercised owner-only project deletion.
- Both platforms corrected a seeded journal capture and reread the correction.
  The original transcript remained intact. iOS deleted the capture through its
  native context menu. This checks journal storage/editing, not microphone capture.
- Native typing exposed lost final characters in SwiftUI field callbacks. Auth and
  composer text now observe bound native state; submit/blur reads the native value.
  Exact titles were checked in Postgres. The task Send button has a full 44pt touch
  target, verified with a center tap. Tab-level composers reserve navigation space
  while the software keyboard is hidden.
- Android's task and project editors were empty placeholders. They now provide
  core text editing, task status, subtask navigation, and deletion through existing
  query/mutation hooks. Unknown project access stays read-only; project deletion
  is owner-only. A seeded view-only project membership displayed disabled text and
  status controls with no Save/Delete actions in the Android task editor. These
  are core editors, not full ports of the iOS advanced forms.
- An iPad Pro 11-inch (M5) simulator completed optional setup and displayed the
  project list beside the navigation rail. Its session used the existing Clerk
  development-ticket flow; password/MFA UI acceptance was on the two phones.
- The combined code passes 692 local tests, including 133 API tests against a
  separate real Postgres database. Repository typechecks and lint pass (0 lint
  errors). CI also passes on the native-fix commit. Native tests are needed here:
  types and unit tests did not reveal placeholder Android editors or touch targets.

Temporary account credentials, diagnostic logging, local environment files, and
Metro routing overrides are excluded from the change. Screenshots and build/test
logs are retained locally under `/private/tmp/lucidity-integrated-acceptance`.

## Remaining native and release limitations

The earlier synthetic provider checks remain the evidence for optional-computer
recovery, permissions, approvals, and compatibility. This integrated run does not
claim real provider quota/expiry testing, OAuth-provider login, microphone capture,
image attachments, physical-device backgrounding, complete network loss, or
production-store acceptance. iPad Split View/resizing and the hardware/soft Return
matrix remain release checks. Android advanced task fields and project sharing
controls still need their dedicated UI work; computer settings does not yet port
the entire iOS service configuration form.

`check-android` reports source-audit warnings for untwinned SwiftUI routes. Metro
maps these to React Native shims, so an import warning alone does not prove a native
crash or feature parity. The native scenarios above identify what was exercised.

The published npm 0.1.0 service predates this protocol. Activation requires the
additive API migration/deploy, a service release containing this branch, and a
compatible phone build, in that order. Building and merging this change does not
publish a new npm package or upload a TestFlight/Play build. The installed daemon
was not restarted against an incompatible production API.
