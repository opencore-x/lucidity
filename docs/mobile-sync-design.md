# Mobile interactions and synchronization

Status: **first Card Studio slice implemented**, 17 September 2026. The broader
application rollout remains under parent #25. See the implementation record below;
subsequent sections retain the architecture and rollout direction.

Lucidity tracking: **#25 — Local sync: instant interactions and durable offline
changes** is the existing parent, expanded with this design. **#449 — Card
Studio: instant interactions and durable preference sync** is its attached child.
After #449 finishes, return to #25 with validation and remaining cases. Keep the
parent open for the feature audit and additional agent-created subtasks. The
essential proposal is also stored in the tickets so agents can work without this
local document.

## Implementation record — 17 September 2026

- One account-keyed `CardStudioProvider` owns hydration, reads, foreground refresh,
  and background sending. `CardStore` projects pending commands over confirmed
  data, including edits made while another response is in flight.
- `expo-sqlite` stores the confirmed snapshot, pending operations, and viewed
  faces in one atomic row per API/account. Legacy JSON read snapshots are imported.
  WAL and `synchronous=FULL` are enabled. Invalid durable records block writes;
  storage failures are surfaced rather than interpreted as an empty queue.
- Flips animate locally and remember the viewed face on the device. Explicit
  gallery style remains the account default. Gallery add+style is a single command.
- Preferences and explicit habit check-ins are durable; focus commands and habit
  creation/editing still require server confirmation. Their returned data updates
  the local view without waiting for an aggregate refetch.
- `POST /api/card-studio/sync` commits the effect and account-scoped operation
  receipt together using a single PostgreSQL statement. Repeated delivery returns
  its original acknowledgment, including after another device makes a newer edit.
- Migration `0039_card_sync_receipts.sql` is applied to the configured Neon
  database. Existing queued receipts are retained for the account lifetime.
- The current sender processes commands sequentially and uses bounded requests,
  backoff, and foreground retry. Failed entities can be retried or discarded;
  unrelated entities remain eligible. Coalescing unsent commands and parallel
  sending across entities are future optimizations under #25, not implemented here.
- Logout stops sending; records remain scoped on the device so returning to the
  same account can resume. Account deletion/storage retention policies across all
  data types still belong to the parent audit.
- Native runtime is **3** because SQLite is a new native dependency. Build a new
  development/store binary; do not send this JS to runtime-2 binaries.

Validation: 12 mobile synchronization tests and 8 real PostgreSQL API integration
checks pass; mobile/API types and changed-file lint pass. A local Xcode simulator
build was installed while retaining sign-in. Native checks verified SQLite cache
migration, gallery style changes, flipping Focus both ways with the API paused,
and Remove/Undo surviving termination/relaunch offline and draining after resume.
Test changes were restored to the exact original preferences. The signed iPhone build was installed on the paired iPhone 14 Pro; Android JavaScript
export also passes with development configuration. Android native acceptance remains outstanding. The repository's
Android twin audit reports 27 existing modules outside this change.

## Objective

Card navigation and presentation respond immediately. Personal changes survive
an app restart after being saved on the device and synchronize when the API is
reachable. Server responses and background refreshes must preserve newer local
intent. Introduce the contract through Card Studio before migrating other areas.

## Observed implementation

- Mobile already uses TanStack Query. Card Studio has JSON snapshots for cached
  reads but no durable queue for writes or optimistic mutation handling.
- `useStudioMutation` serializes preferences, habits, and focus writes under one
  scope. Its shared pending state disables unrelated controls. `onSettled`
  returns the aggregate invalidation promise, extending pending through refetch.
- The current local flip implementation waits for a preference response before
  starting its animation. This directly puts network latency into flipping.
- Browsing gallery variants does not submit preference changes. The screen reads
  an aggregate snapshot. Its GET also ensures default preferences exist and
  settles expired focus sessions on the server.
- Each `useCardStudio` consumer installs its own hydration, persistence, and
  foreground effects. TanStack shares the query cache and deduplicates in-flight
  requests, but these extra effects are unnecessary work.
- The journal has a separate file-backed upload queue. It provides a useful
  precedent, but its best-effort persistence and overflow policy are unsuitable
  as the contract for saved user settings. Do not copy it into every feature.

These findings establish network dependencies; they are not latency benchmarks.

## Interaction policy

| Interaction | Visible behavior | Persistence and synchronization |
| --- | --- | --- |
| Flip a card | Animate immediately using mounted content | Remember the viewed face locally; an explicitly chosen gallery style remains the account default |
| Browse gallery / open information | Render available local data immediately | Refresh stale data in the background; browsing does not modify preferences |
| Add/remove, choose default style, reorder | Update the deck and gallery together immediately; keep Undo available | Persist the change and its pending operation together, then synchronize |
| Habit check/uncheck | Update immediately | Queue an explicit checked value for the habit/date |
| Create a habit | Show the local item immediately | Use a stable client ID and server deduplication before enabling retries |
| Focus start/pause/resume/end | Respond with a local timer and explicit sync state | Requires a timestamped session contract and cross-device reconciliation first |
| GitHub / weekly readouts | Keep cached content visible during refresh | Fetch on the appropriate freshness policy; first load can show a placeholder |
| OAuth connection / permission-dependent action | Show genuine pending, success, or failure | Completion depends on confirmation from the service |

Separating viewed face from default style is a proposed product rule. A flip need
not be an account settings write. If remembering the last face across devices is
desired instead, enqueue the final face in the background; animation still
starts locally. Repeated flips must never wait for a server response.

## Components and ownership

1. **Local view state** owns animations, selection, and temporary previews.
2. **TanStack Query** continues to provide shared query results, freshness,
   request deduplication, and background refreshes.
3. **A shared SQLite store** holds confirmed records plus an outbox: pending
   operations that still need server acknowledgment. Commit each durable local
   edit and its operation in one transaction. Use `expo-sqlite`; verify the
   installed native runtime and plan a development build when adding it.
4. **One synchronization coordinator** owns sending, retrying, acknowledging,
   and reconciling operations. Feature components dispatch typed commands and
   consume state; they do not each install a sender or foreground listener.

For migrated data, the displayed value is the confirmed value with pending local
operations applied. TanStack receives that projection. It is not an independent
authority for the same mutable records. A refresh updates the confirmed value
and reapplies outstanding edits, so an old response cannot undo a newer tap.

TanStack also supports persisted mutations. That is a viable smaller design for
a limited set of settings, but it does not define operation identity, server
deduplication, conflict policies, or atomic local edits for us. For the intended
shared foundation, choose the explicit outbox as the sole durable retry owner;
do not run both systems against the same writes.

## Delivery and reconciliation rules

- Every operation has a versioned payload, stable ID, account/environment scope,
  affected entity, and base server revision where relevant. Credentials are
  obtained at send time and are not stored in operation payloads.
- The server accepts retries safely, recording operation IDs and acknowledgments
  atomically with changes. A response lost after a commit must not create a
  second habit or reapply an old preference later.
- Queue explicit intent such as `style = act` or `checked = true`. Avoid retrying
  toggles or replacing a complete preferences document from an old snapshot.
- Preserve order for dependent operations on the same entity. Independent
  entities can sync concurrently. Combine superseded, unsent preference edits
  when safe; never rewrite an operation already in flight.
- For personal preferences, merge changes to independent fields. On a stale
  same-field revision, fetch current state and reapply the outstanding explicit
  local intent before resubmitting. The latest accepted edit wins, which means a
  reconnecting device's old intent can win; document that tradeoff. Undo is a new
  explicit operation. List ordering needs a separately tested move/rebase rule.
- Preserve offline edits on temporary network errors and retry with backoff and
  jitter. Resume on foreground/reconnection. Do not depend on iOS running the
  sender after the app is terminated.
- Pause for expired authentication. A different signed-in account must never
  receive the previous account's queued operations. Define logout retention and
  clearing explicitly before rollout.
- Permanent validation or access failures become actionable failed operations.
  Reconcile only the failed intent and preserve later edits. Never silently
  discard saved work or blindly restore an old whole-cache snapshot.
- A disk write failure means the change is not durably saved. Show that failure;
  do not label in-memory changes as saved on the device. Enforce backpressure
  instead of silently deleting old operations when storage is exhausted.

## Focus needs a separate contract

The current API timestamps start/resume using server receipt time and computes
elapsed time on pause/end. Replaying these requests much later would change the
recorded duration. A generic durable queue cannot repair that behavior.

Before supporting offline focus commands, define stable session/event IDs,
ordered events, elapsed-time accounting across backgrounding/restart, acceptable
clock skew, and the resolution of two devices starting sessions. The server's
one-active-session rule must remain explicit. A rejected competing session
should preserve recorded local work for reconciliation rather than losing it.

## Refresh and interface behavior

- Bootstrap storage and connectivity/foreground subscriptions once per account.
- Keep preferences independently cached from habit/focus/weekly data. Update
  affected records from acknowledgments; refresh only affected queries when
  necessary. A background refresh must not keep an unrelated button disabled.
- First load without data can show loading. Cached content remains usable during
  refresh. Normal flips have no network spinner.
- Show a quiet sync indicator for prolonged pending/offline changes, with useful
  error details and retry controls when needed. Distinguish saved on device from
  synchronized. Never show synchronized before the server acknowledges.

## Incremental delivery and acceptance

1. Make flips local, remove network-dependent animation, and consolidate read
   hydration/foreground effects. Preserve existing server-confirmed behavior for
   data mutations until their durable path exists.
2. Add and test the shared store/coordinator plus server contracts for card
   preferences and explicit habit check-ins. Adopt instant local updates there.
3. Add stable creation IDs and the focus event contract. Migrate other features
   individually after their retry/conflict semantics are defined. The journal's
   migration is a separate change, preserving existing pending recordings.

Acceptance includes airplane mode followed by app termination/reopen, rapid
edits with delayed responses, a lost acknowledgment after server commit, edits
on two devices, switching accounts with pending work, disk-full failures, and
permanent API rejection. Focus additionally needs interruption and cross-device
session tests. Validate that gallery browsing emits no preference mutations and
that the flip animation begins without waiting for a network request.

## References

- [TanStack optimistic updates](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates)
- [TanStack mutation persistence and scopes](https://tanstack.com/query/latest/docs/framework/react/guides/mutations)
- [Expo SQLite persistence and transactions](https://docs.expo.dev/versions/latest/sdk/sqlite/)
