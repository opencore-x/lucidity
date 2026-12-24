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

Transport and admission intervals omit retried turns whose wire timing cannot be matched to one attempt. The `recovery` object reports time from first attempt to first retry and to durable commit. The Desktop and mobile resend gates require a scoped status query and an explicit `missing` reply for the saved request and revision after the fault and before the retry. Multiple valid replies are allowed. The Desktop driver reports a fixture assertion even if the workbench catches the send exception.

Use the controlled pre-commit probe to require two valid missing receipts before a Desktop retry.

```sh
LUCIDITY_FIXTURE_MULTI_MISSING=1 pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts precommit relay 1 0 1
LUCIDITY_FIXTURE_MULTI_MISSING=1 pnpm --filter @lucidity/api exec tsx ../../scripts/code-chat-reliability/run.ts precommit-overlap relay 8 200000 1
pnpm --filter @lucidity/api exec tsx --test ../../scripts/code-chat-reliability/retryEvidence.test.ts
```

The first reply temporarily makes the sender's Workbench view read-only. The second restores it. The daemon generates both receipts and the relay retains its normal controller checks. The fixture still requires the same request body, one durable acceptance and counted provider invocation, an empty outbox, and both terminal projections.

## Verified client outboxes (LUCI-643)

```sh
pnpm --filter @lucidity/api exec tsx --test --test-concurrency=1 ../../packages/shared/src/clientCodeWrites.test.ts ../../packages/shared/src/verifiedCodeDelivery.test.ts ../../scripts/code-chat-reliability/verifiedCodeAdmission.test.ts
pnpm --filter @lucidity/desktop exec tsx --test --test-name-pattern='verified workbench|shell|outbox|saved message' src/workbench.test.ts src/deliveryStore.test.ts
```

The Desktop test reopens its protected outbox with a fake encryption adapter, resolves a lost acknowledgment through a second route, and hands the accepted ID to the existing RoomClient pull. The mobile fixture persists eight real mobile wire shapes through the file outbox, reloads them after four pre-commit and four post-commit losses, and verifies one SQLite acceptance and fake provider start per ID. Its timing starts at the in-process adapter send. It excludes protected storage, physical transports and provider startup.

New verified delivery is opt-in through the Desktop workbench connection or a provider bound to the current mobile room client. Each route requires an explicit current write grant. The provider supplies authenticated pairing, per-request authorization and bounded transport operations. An unavailable route can only be followed by a verified receipt lookup. A saved verified request stays in review if its scope changes, authorization is denied or the outcome is ambiguous. The client does not switch that saved record back to ordinary relay dispatch. Main, attachments, provider changes, approvals and Terminal retain their existing paths.

Installed clients supply no provider and continue using ordinary relay delivery. The fixtures retain the current readiness and conversation checks, so they do not establish WAN-independent startup, transport authorization on physical devices or safe rollback to a client predating the frozen record. Activation still needs compatible versions, authenticated send and receipt providers, and a rollback plan before freezing any installed client's draft.

## Scoped Code writes (LUCI-643)

```sh
pnpm --filter @lucidity/api exec tsx --test --test-concurrency=1 ../../scripts/code-chat-reliability/verifiedCodeAdmission.test.ts ../../packages/shared/src/verifiedCodeDelivery.test.ts
```

These fixtures supply separate trusted pairing and Code write grants. They drive the relay's controller publisher, the daemon's scoped admission gate and durable queue, and the frozen delivery helper against disposable SQLite. They exercise control transfer, re-pairing, expiry, pre- and post-commit loss, restart, and uncertain turns. Timing samples cover eight simultaneous worktrees. The in-process interval starts at the admission gate. The synthetic private HTTP interval starts with the request to a loopback listener with an injected channel identity; it includes neither real pairing nor a production transport handshake.

Installed routing stays off. The existing optional relay controller observation provides the current controller and approved runtime, while the daemon has no production issuer of scoped write grants. A future transport must supply a unique authenticated channel ID and current pairing binding. A separate authorized issuer must bind the explicit Code write scope and worktrees to that channel, pairing generation, expiry and current daemon controller fence. The lookup must revoke stale bindings on disconnect or re-pair. Until both sources and the write transport are installed and verified, the gate denies sends and receipts. A receipt lost during revocation can be recovered by the same peer with renewed control and a fresh grant. The frozen request remains unchanged, and an explicit validated missing receipt is required before retry. Physical devices, production credentials, approvals and Terminal are outside this fixture.

## Verified Code delivery and output round trip (LUCI-643)

```sh
pnpm --filter @lucidity/api exec tsx --test ../../scripts/code-chat-reliability/verifiedCodeRoundTrip.test.ts
```

Run with the workspace dependencies and compiled shared package available. The test uses a temporary Desktop file outbox with a synthetic encryption adapter, separate fixtures for write and receive-only grants, private HTTP loopback, and disposable daemon SQLite. It drops eight acknowledgements after commit, reopens the outbox, and recovers each receipt through a second verified write route. It then starts Desktop and mobile scoped output watchers and drops their first route after the first saved delta. Each worktree must record exactly one SQLite acceptance, one fake provider start, and one terminal event. The fixture also checks an expired write grant, controller transfer, watcher cancellation, a cancelled fake provider result, and rejection of stale or expired output.

The test reports p50 and p95 across eight worktrees for submission before the outbox save to SQLite acceptance, submission to first saved delta, and output disconnect to the first resumed event. The resume interval includes the authenticated pull and the fixture's release of the next saved event. The test constructs the grants in process and does not exercise production issuers, installed client wiring, real discovery, or physical devices.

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

## Regression gate (LUCI-635)

Use the checkout's normal workspace dependencies and build the shared package before running. The mobile room client, receipt logic and history projector load under Node. The fixture tsconfig maps mobile's source alias without loading Expo.

From the checkout root:

```sh
node --import ./apps/api/node_modules/tsx/dist/loader.mjs scripts/code-chat-reliability/regression.ts quick
node --import ./apps/api/node_modules/tsx/dist/loader.mjs scripts/code-chat-reliability/regression.ts matrix
TSX_TSCONFIG_PATH="$PWD/scripts/code-chat-reliability/tsconfig.json" node --import ./apps/api/node_modules/tsx/dist/loader.mjs scripts/code-chat-reliability/stress.ts 934635 10000
```

The quick gate runs three isolated relay fixtures. The matrix runs ten, including one and eight worktrees. Each has a 75-second default bound. The second gate argument overrides the bound in milliseconds. The runner prints machine-readable per-run results and aggregates. It reports failing runs individually and records a killed run as censored. Failed runs have no success denominator or latency sample. The gate exits nonzero on a failed or censored run, failed submission, or mismatched turn and provider counts. The proposed five-second convergence target is also included as a result.

To reproduce a specific integrated failure, run the same arguments from its `args` field against `run.ts` with `TSX_TSCONFIG_PATH` set as above when the scenario is `mobile`. Set `LUCIDITY_FIXTURE_TRACE=1` when investigating a fixture that stops before writing a report. It emits synthetic request IDs, stages and per-process monotonic timestamps so the gate can keep the last 64 marks on a timeout. To rerun one modeled failure, use `stress.ts 934635 1 INDEX`, where `INDEX` is the reported zero-based scenario index. The seed, index, client, worktree count and fault family select the same sequence.

The integrated suite uses Desktop's real workbench and file outbox, and the mobile room client, durable delivery decision and history projection. The mobile fixture writes the frozen request to a disposable file and reloads it into a fresh room client. It covers a Desktop-origin turn pulled on mobile and mobile-origin turns projected on Desktop. The real relay and one daemon queue with SQLite serve both clients, with one counted fake provider. Mobile cases cover loss before admission, lost acknowledgements, duplicated and reordered frames, same-lane FIFO with independent worktrees, and daemon restart during execution. Mobile identity change is a synthetic presence event sent to the real client's handler. Revision and wrong-workspace checks go through real daemon commands. The Desktop cases also exercise stale history and a process interrupted before commit.

The eight-worktree mobile fixture binds a fresh client to the wrong worktree for a real pull. It verifies that the daemon's accepted receipt names the original worktree and that the receipt and terminal suffix reach the socket without populating the new subscription. The scope audit checks the actual Desktop snapshots and Mobile history projections for every worktree. Its negative control deliberately puts a valid request in a second workspace and checks that the audit fails.

Desktop convergence starts when both clients see runtime-present reconnect (the second client stays connected for the sender restart) and ends on both debounced workbench snapshots. The harness uses a single driver's monotonic clock for this interval. The `crash relay 8 0 1` fixture includes a bounded timeline on success or assertion failure. It measures from the crash trigger and records runtime readiness, relay-observed history requests and responses, and first matching workbench projection by peer and zero-based lane. An ordinal pairs each history request and response. Workbench reads and explicit verification reads carry separate labels. The timeline includes whether a response contained the target terminal run, with no history payload. It reports omitted points and unanswered traced queries.

Mobile timing is driver-observed cross-client convergence. It starts when the new mobile room is ready or daemon presence recovers and includes sequential canonical history checks for the turns. The p95 denominator contains completed observations from reconnect cases. Gap tests and steady-state traffic have no reconnect samples. A run timeout is a failed outcome even when there are earlier successful turn observations in its diagnostics.

The seeded suite is a model, with production mobile receipt handling, the shared receipt decision and contiguous cursor, Desktop history merge, and mobile history projection. It models transport, disk, provider starts and scheduling in memory. Each subscribed peer receives interleaved frames on one simulated wire. Its request-ID dispatch table drops an unsolicited ID, while the audit verifies the resulting placements across workspaces. The model counts interleaved streams, simulated foreign frame drops, absence checks and Desktop-only stale history merges separately. Its generated two-turn-per-worktree sequences are a separate denominator from the integrated runs and have no network or convergence latency interpretation. All expected refusals must retain a draft for review, and accepted outcomes must project on both clients without duplicate execution or cross-workspace placement. Mobile uncertain outcomes must project an explicit `interrupted_unknown` error.

The integrated evidence covers loopback, synthetic histories, fake inference, a file-backed fixture seam for mobile saved requests and headless clients. Physical device storage, renderer presentation, suspension, provider setup, WAN latency and production session changes remain release checks.

### Operational measurements to add after review

Count durable commits, expected retries, mismatched receipts, replay gaps requiring history, interrupted outcomes, wrong-scope rejection, and unanswered delivery checks by client platform, release and route. Track convergence from paired presence to canonical projection in a single client's monotonic clock, with p50/p95/p99, sample count and separate timeout counters. Sample bounded local traces for diagnosis. Correlate by short-lived synthetic IDs or local per-request references, and export only aggregated counters and durations. Keep prompts, output, account and workspace names, paths, credentials and provider sessions out of exported measurements. Start with the above quick gate and scheduled matrix and stress commands before deciding on CI wiring.
