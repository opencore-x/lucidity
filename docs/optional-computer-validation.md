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

## Validation evidence

Use the pinned package manager: `corepack pnpm` (10.28.1).

- All 633 local tests and repository typechecks pass. The API socket fixtures exercise real
  local WebSockets with injected authentication and an account-scoped computer store.
- Runtime pin verification passes: Claude SDK 0.3.267 / bundled runtime 2.1.267;
  Codex 0.153.4 and all 33 generated protocol types. No inference is needed for this.
- Repository lint passes (0 errors, 90 warnings); existing React Compiler and native hook
  warnings remain. Lint success does not establish native interaction correctness.
- iOS and Android Expo exports pass independently, producing Hermes bundles. The
  additional `--platform all` attempt reached web static rendering and failed in
  SecureStore (`setValueWithKeyAsync is not a function`); web is outside this native
  feature acceptance. Export does not exercise native screens.
- Real Postgres authorization/migration tests are supplied by CI. Locally that suite
  is skipped because `TEST_DATABASE_URL` is absent and Docker is not running. A new
  case exercises the actual computer store's account isolation and pairing-date upsert.

| Acceptance case | Automated/source coverage | Native acceptance |
| --- | --- | --- |
| New account, setup skipped, never paired | Shared state tests; both welcome screens; hosted API hooks stay independent; no execution queued | Pending on iOS and Android |
| Paired but asleep / phone network loss | Persisted API identity fixtures; separate network states; rejected sends stay out of transport queue | Pending; check name/date, editable draft, restart and cancellation |
| Missing/expired login; exhausted allowance | Synthetic executor failures, subscription checks, provider affinity tests; repair UI | Pending with real subscriptions |
| Ready / partial feature support / older service | Feature and permission tests; legacy and unknown-major gates; compatible settings/model reads | Pending with separately installed versions |
| Reconnect during active work / approval | Daemon accepted-work deduplication and durable sequence replay; phone no-resend tests; observed approval reducer | Pending through background/foreground and process restart |
| Multiple clients | Real socket observer/read-only/control tests; no cross-account pairing visibility | Pending on two devices |
| Core task/project/collaboration CRUD and journal | Existing API routes/hooks independent of room; existing DB route suite runs in CI | Pending on both platforms |

## Native limitations found in the audit

No iOS simulator or Android device/emulator was booted/connected, so no taps,
permissions, keyboard, backgrounding, voice, or native CRUD flows are claimed as tested.

`check-android` reports 28 routes with direct SwiftUI imports, versus 29 at the base
`99048c6d`. The new connection/history routes are platform-neutral, and computer
settings now uses a platform-selected component. Android's formerly null global model
sheet now implements provider/model/effort, discovery retry, saved model IDs, and
availability guards. Android computer settings exposes connection/provider controls;
the existing full iOS service configuration form has not been ported.

The remaining route audit failures include task/project/journal and coding routes.
They predate this feature and are release blockers for claiming full Android native
acceptance. A JavaScript bundle can succeed while one of those routes fails at runtime;
matching filenames and TypeScript success are not parity evidence.

No provider live smoke calls were repeated for this UI/availability change. Both
providers' authenticated smoke evidence is recorded in the merged provider plan;
run the remaining native scenarios before activation. No hosted AI, billing fallback,
automatic provider switching, or cross-provider session transfer is included.
