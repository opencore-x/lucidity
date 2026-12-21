# Code chat reliability harness

Run from the repository root with Node 22 or later. Install the pinned workspace dependencies and build the libraries the fixture imports.

```sh
pnpm --filter @lucidity/desktop... --filter @lucidity/api... install --frozen-lockfile --ignore-scripts
pnpm --filter '@lucidity/desktop^...' --filter '@lucidity/api^...' build
```

```sh
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts baseline relay 1 0 10
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts drop relay 8
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts precommit relay 8 1000000
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts precommit-overlap relay 8 0 1
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts ack relay 8
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts crash relay 8
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts stale relay 8
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts baseline direct 8 1000000 10
```

The arguments are scenario, route, worktree count (1 or 8), synthetic event count (default 0), and rounds (default 1). Fault scenarios use a fresh fixture and one round. A baseline round starts one turn per worktree and waits until both clients agree with SQLite before the next round. To compare profiles, repeat with both routes, both lane counts, and 0 or 1,000,000 events. The million-event fixture seeds up to 200 frames per historical run, with matching completed queue records and a synthetic provider session per worktree, and divides the runs across the worktrees. It restarts the daemon before measurement so the queue loads those records. Add `sessionless` after the round count to exercise the same history with no saved provider sessions.

The sender calls the same `RemoteWorkbench.call('send')` operation as the Desktop composer. Two workbenches use independent RoomClients and real loopback WebSockets. The sender's FileDeliveryStore writes to a temporary directory with a plaintext test adapter for Electron secure storage. The API fixture runs `createRoomHandler` with stub account and computer storage and no push delivery. The daemon child uses `startRoomClient`, ordinary admission, the durable queue, actual fixture Git worktrees, and SQLite. Its Code handler emits one counted fake invocation and a delta, then waits for the driver to release it. Each scenario uses a temporary Git repository without a remote and a disposable daemon home with no inherited service credentials.

- `drop` discards the first Code envelope before forwarding it. SQLite must have no run at the point of loss. Desktop closes and reopens the outbox, checks delivery status, and must replay the same request ID and body.
- `precommit` waits for both clients to project the completed control worktrees, forwards one target normally through the relay and kills the daemon while it is paused immediately before the real SQLite admission call. The sender and observer stay connected to the relay. Before and after the kill, the target must have no run, event or queue row. After restart, the sender must receive an explicit missing receipt before replaying the same request, with exactly one commit and provider invocation.
- `precommit-overlap` uses the same kill and recovery assertions once the control turns have durable terminal receipts and cleared their outbox entries. It lets their pending workbench projections race the disconnect. The result counts controls whose final projection predicate was still pending just before the kill.
- `ack` discards the sender's turn frames after SQLite has accepted the request. Desktop must clear the outbox through delivery status with one send and one provider invocation.
- `crash` sends SIGKILL after the fake provider's first persisted delta. Reopening the same SQLite file must preserve an `interrupted_unknown` result and surface review on both clients.
- `stale` holds an observer history response until the durable terminal frame has been projected live, then releases the earlier response. Both projections must retain the terminal outcome. This faults one of the submitted turns, including in the eight-worktree profile.

The `direct` route forwards the same parsed Code request from Desktop's socket adapter straight to the daemon's existing room socket inside the test process. It skips the relay's controller and room-routing checks for that one envelope inside the fixture. It shares the daemon's socket admission and leaves presence, queries, replies and observer traffic on the ordinary relay. The comparison measures this bypass on loopback and does not model the additional savings or trust boundary of an authenticated local IPC implementation.

JSON output includes the source revision, machine/runtime, attempt and outcome counts, and p50/p95 with sample counts in milliseconds. `acceptBegin` is the SQLite admission call after daemon-side validation. `provider` is entry to the counted fake Code handler, which includes queue scheduling and dispatch from commit. `senderDelta` and the terminal marks are emitted workbench snapshots. There is no Electron render, SDK setup, inference, hosted-network latency or synchronized cross-machine clock in this run. The child uses the same machine's performance time origin, so sub-millisecond cross-process measurements are approximate. The wait at the fake provider and forced recovery windows affect end-to-end numbers. Missing marks have null percentiles. Failures exit nonzero with a request-ID trace in monotonic milliseconds per process, plus per-peer prompt and reply presence, text matches, live state, prior projections and the durable run state. Diagnostics contain match flags and IDs. Output records the Git HEAD and whether the worktree was dirty when the fixture started.

Transport and admission intervals omit retried turns whose wire timing cannot be matched to one attempt. The `recovery` object reports time from first attempt to first retry and to durable commit. A delivery status reply counts as missing only when it explicitly says `missing` for the target request ID.

## Daemon performance

Run the same profiles on the baseline and candidate using the same Node version and Mac. Enable fixture-only timing with `LUCIDITY_FIXTURE_PROFILE=1`.

```sh
LUCIDITY_FIXTURE_PROFILE=1 pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts baseline relay 1 1000000 3 sessionless
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/storageProbe.ts
```

Repeat with one and eight worktrees, zero and one million events, and both session profiles on populated history. Empty history has no saved sessions. Use the same time bound per profile and keep timeouts as censored results. A seeded fixture emits separate daemon profiles before and after the seed. Use the last profile for comparison. The profiles cover the child lifetime, including history queries and background work. The 10 ms event-loop histogram includes its timer resolution. Synchronous method timings can nest, so their totals overlap.

The focused storage probe runs the daemon's pull handler, session lookup and queue against isolated SQLite. It accepts event count, completed queue count and sample count as optional positional arguments. It records the cost of opening a ledger without the session index, bulk seed time and logical SQLite size. The probe keeps the queue paused at readiness and verifies the replay sequence without a provider. Seed timings describe fixture inserts, which use one transaction. Live append timings in the loopback profiles include the normal per-event transactions and diagnostic export.

## Same-host Code proof (LUCI-634)

```sh
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/localCode.ts 1 32
pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/localCode.ts 8 32
pnpm --filter @lucidity/api exec tsx --test ../../scripts/code-chat-reliability/{localAuthority,convergence,report}.test.ts
```

The first phase runs with no remote relay process or connection. Real Desktop workbench code persists a Code message in a disposable outbox, sends through the scoped fixture connection, clears the outbox on acceptance and projects the canonical prompt and reply. The driver also submits a batch with the real RoomClient, checks its receipts and pulls the terminal suffix. Only then does it start the loopback API relay and connect the remote observer. The observer verifies the offline history and sees subsequent live terminals. The remaining phases exercise both routes into the **same** production daemon room dispatcher, queue, SQLite store, and counted fake provider.

The test bridge models same-host transport with an in-process client socket and a private loopback daemon link. A preauthorized synthetic grant binds the account, device, computer, worker IDs, protocol and expiry. Every operation checks the grant, scope and current control generation where applicable. The existing relay authenticates synthetic accounts and runs its usual routing and observer checks. The fixture requires those checks plus its shared authority. Denial of stale approval and Terminal input is tested at this shared boundary without creating a PTY or asking a provider for permission. Runtime protocol checks, expiry, local grant invalidation and the control holder are simulated. The test does exercise real daemon workspace revision and update-admission rejection.

Steady-state local and relay samples use the same RoomClient driver and SQLite authority for 1 or 8 worktrees. The reported submit-to-ack latency begins at the driver send, after setup and outside the Desktop outbox path. Local and relay acknowledgements are counted only on the dispatching path. Reported percentiles use nearest rank. Large synthetic-history behavior remains covered by the existing storage probe and relay fixture. Unavailable intervals report null percentiles and missing sample counts. Cold local has one round, healthy routes use the requested round count, and the relay jitter phase has one round with deterministic 20–55 ms request delay. There is no traffic shaping or change to network settings.

The fault cases drop an acknowledgement on each route, reconcile the matching accepted receipt over the other route and require no resend. Another case kills the daemon after relay forwarding at its pre-commit pause. The local client may resend only after the same ID and revision return an explicit missing receipt. A kill after provider start leaves one durable uncertain outcome for review. The fixture compares the clients' canonical history and checks the durable acceptance row and counted invocation for each successful turn.

**Production decision: no-go for enabling offline Code writes from this evidence.** The fixture preauthorizes devices and simulates control transfer, deauthorization and expiry. It starts the daemon's ordinary room client against the test bridge, with managed startup replaced by explicit fixture initialization. The installed daemon still requires current relay readiness to resume managed admission. A production route needs its own trusted cold-start bootstrap, a bounded revocation contract across partitions, control arbitration with remote devices, update-supervisor compatibility, and cold-start tests on installed clients. The proof covers a fake provider and same-process synthetic transport. It does not measure production IPC, physical Wi-Fi, hosted inference or production p99.
