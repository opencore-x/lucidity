# Code chat runtime redesign

I investigated the four October 1 screenshots and both Paper Plane uploads on October 2, 2026. The strongest finding is that reconnect recovery can declare a live fleet worker dead. A follow-up then tries to resume its still-running Codex thread, and that conflict changes the health of the entire provider. I would keep the Claude Agent SDK and Codex App Server, and rebuild Lucidity's execution coordination around one owner for every turn.

This is an investigation and implementation proposal. It does not change the running daemon, upgrade packages, or deploy a mobile build. Source inspected: `b77d3fb7`. The installed daemon is the global npm package `@opencorelabs/lucidity@0.7.0`, not this checkout's `dist`.

## What the screenshots and diagnostics establish

The uploads are `~/.lucidity/incidents/2026-10-01T11-39-08-516Z.json` and `2026-10-01T11-42-48-461Z.json`. I correlated request IDs with the files under `~/.lucidity/turns/`, rather than treating the bundle's headline as the diagnosis.

| Symptom | Evidence and cause | Confidence |
| --- | --- | --- |
| A request to review code fails on `git add -A` | Three requests end before inference because the baseline snapshot cannot read `K/hardware/wiring-diagrams-previous-supplier/aura.jpeg`. `runCodeTurn.ts:250` requires `snapshotTree()`, which stages the entire nonignored tree into a temporary index (`worktree.ts:200`). The real Git index is preserved, but an unrelated unreadable file blocks even a conversational review. | Confirmed. The OS reason for that file's access denial is not established. |
| Worker 1 appears to fail while Codex keeps working | Worker `01a0f740-92f1-7703-a422-af2017722c23` has a synthetic restart error at sequence 40, followed by more tool/text events and a complete answer at sequence 893. The pull handler checks `inFlight` and the durable queue (`room/client.ts:530`), but a fleet worker is started directly by `conduct.ts:338`. Only its parent request is in the room registry. | Confirmed in the real log and reproduced with the installed dispatcher. |
| “Working?” fails with “already has an active writer” | Both failed follow-ups resume Codex thread `01a0f740-b872-73c3-a9f6-611c14867a01`, the original worker's thread. The parent fleet owns `room:code:<repo>` while the follow-up owns `room:code:<repo>:<worker>` (`room/client.ts:832,862`). The original worker never acquires that worker lane. | Collision is confirmed. The different lane keys reproduce concurrent admission; no orphaned process is needed to explain this incident. |
| “Codex needs a check” after that conflict | `HealthAwareExecutor` converts every unrecognized run error into `auth: unknown, problem: unavailable` (`executor/health.ts:24,50`). `computer.ts:206` then blocks inference for the provider. A single busy thread invalidates previously verified account readiness. | Confirmed by an installed-code fixture. The bundle does not record the exact health payload behind the alert. |
| Blank repo conversation with “1 queued” | Two later in-place requests have only a queued receipt and then a user cancellation, with no running event. The parent fleet still owns the repository lane. The queue receipt identifies neither its blocker nor the worker conversation containing the active work. | The queue wait is confirmed; the precise rendered screen state was not reproduced on a device. |
| Paper Plane headlines an older outbound loss | The classifier calls delivered errors `ok` (`room/incidents.ts:170`). It selects an older missing request over the current execution failures. Daemon logs retain only 24 hours (`turnLog.ts:59`), so absence alone cannot establish that an older request never arrived. | Confirmed classifier limitation; the older request's original outcome remains unknown. |

The worker's final answer is recoverable. I saved its original text locally in `.context/chat-architecture/recovered-jaquar-review.md`; this is recovery of an earlier answer, not independent verification of its firmware conclusions. The phone removes its pending subscription when an error is terminal (`apps/mobile/lib/roomClient.ts:1650`), so later output has lost its normal delivery path.

I ran a small reproduction against the installed package, with temporary logs and fake provider work. It produced `delta → error → delta → done`, admitted the worker follow-up while the parent lane was occupied, and changed authenticated provider health to unavailable on an active-writer error. The script and results are in `.context/chat-architecture/`. Those scratch files contain local evidence and are not the durable implementation plan.

The screenshot's permission error is not evidence of disk exhaustion. I separately removed npm/pnpm download caches and Xcode's regenerable copied iPhone debugging symbols. The first cleanup increased available space by about 0.7 GiB and the symbols cleanup by 1.86 GiB. Other workspaces were writing concurrently, so final free space was about 3.4 GiB, rather than the sum of those gains and the initial 2.1 GiB.

## The boundary I would change

The September SDK migration plan already called for distinct conversation, provider-session, turn, request, and workspace identities. The implementation has useful pieces, including provider-tagged resume handles, a durable queue, sequenced replay, and provider control methods. Their ownership is still split between the room dispatcher, fleet runner, queue, provider `LiveTurns`, and phone callbacks. Each path can decide a different answer to “is this turn running?”

I would put an execution coordinator in the daemon. It owns admission, state transitions, queue dependencies, provider-session ownership, cancellation, and recovery for all callers. Fleet execution submits ordinary child runs through it. Scheduled jobs and personal chat use the same execution contract, with their own permissions and conversation scopes.

```mermaid
flowchart TD
  UI[Phone or desktop conversation view] <-->|Commands and cursor-based events| Relay[Authenticated relay]
  Relay <--> Coordinator[Daemon execution coordinator]
  Jobs[Automations and fleet planning] --> Coordinator
  Coordinator <--> Ledger[Local durable conversation and run ledger]
  Coordinator --> Workspace[Workspace and checkpoint service]
  Coordinator --> Claude[Claude Agent SDK adapter]
  Coordinator --> Codex[Codex App Server adapter]
  Claude --> Events[Provider events with native identifiers]
  Codex --> Events
  Events --> Coordinator
```

The relay transports authenticated messages. A connected socket proves connectivity. It does not prove that an account is signed in, a thread is idle, or an answer succeeded. The phone renders durable conversation state, including optimistic drafts waiting for acknowledgement. Reconnecting requests a snapshot and subsequent events; it cannot terminate a run.

I would give the coordinator a local SQLite ledger with transactions for accepted commands, run state, queue dependencies, provider bindings, and published event cursors. It lives on the paired computer because execution and native provider sessions live there. The hosted service can later mirror history, but connectivity to it must not be required to finish an accepted turn. Choosing the SQLite driver and proving its packaging on all supported platforms belongs in the ledger change.

| Identity | Meaning |
| --- | --- |
| `conversationId` | Stable Lucidity conversation, independent of UI route, repository label, and provider. |
| `commandId` | Idempotency key for send, cancel, steer, or approval. Repeating the same command returns its existing receipt; changed content under the same ID rejects. |
| `runId` | One execution attempt, with optional `parentRunId` for fleet work. It is distinct from the worker identity. |
| `workspaceId` | Registered checkout or worktree, resolved to a canonical path. Provider changes do not recreate it. |
| Provider binding | Provider, native session/thread ID, effective model/effort, workspace, and permission/config revision. Native IDs stay in the adapter boundary and daemon ledger. |
| `providerTurnId` / `itemId` | Native identifiers preserved for completion, tool correlation, steering, and debugging. |
| `ownerEpoch` | The daemon supervisor generation holding execution ownership. A new generation reconciles abandoned runs before scheduling another writer. |

One active writer is allowed per provider binding, with a separate lease for a writable workspace. Locking only a request ID is insufficient: two different requests can resume the same native thread. Integration into a shared branch takes its own repository lease for the integration phase. An entire fleet should not occupy the bare repository lane while its isolated workers run. Resources are acquired together in a consistent order, avoiding parent/child lock waits.

## Turn and provider contracts

The normal lifecycle is `accepted → queued → starting → running → completing → succeeded`. A permission request enters `waiting_for_input`. Stop enters `cancelling`, and becomes `cancelled` only when the adapter confirms the run stopped and its writer is released. A disconnected or crashed owner can enter `reconciling` and then `interrupted_unknown` if its outcome cannot be established. Tool progress keeps a run active even when it emits no text.

Only the coordinator commits lifecycle transitions. Exactly one terminal result is allowed per attempt. A late provider event after a terminal is recorded as a protocol violation for reconciliation, rather than appended as ordinary continuation. In the existing incident, the synthetic error was wrong; simply dropping everything after sequence 40 would hide a valid answer while the process still runs. Removing false terminal decisions and enforcing terminal monotonicity have to land together.

The accepted command, initial run state, and replayable acknowledgement belong in one local transaction, committed before inference starts. Publication follows persistence. Disk failure before admission rejects without starting work. Disk failure during execution becomes an explicit durability fault: stop admitting dependent work, retain ownership while settling or reconciling the provider, and never silently claim the output is safely stored. Sequence gaps require replay or a full authoritative snapshot.

This does not promise exactly-once external side effects. A crash between an external tool action and its recorded result can leave an uncertain outcome. Recovery must reconcile the native provider session and available tool evidence, or ask for deliberate retry. It must never automatically rerun the prompt just because a socket or daemon restarted. An expired lease alone is not proof that the old process stopped.

Both adapters should expose an owned session/run handle with capabilities, a typed event stream, steer, interrupt, state inspection where supported, and asynchronous disposal that confirms release. The normalized event stream must retain native turn/item IDs, message phases, tool outcomes, permission requests, and structured error information. Today's four-event `ExecutorStreamEvent` loses much of that detail (`executor/types.ts:77`), and Codex RPC errors are reduced to message strings (`codexRpc.ts:109`).

For Codex, I would keep a supervised App Server connection alive across turns of a bound session instead of starting a competing child for each resume. Process sharing across different conversations is optional and must respect workspace, MCP, and permission isolation. Claude remains behind the Agent SDK's query/session lifecycle. The coordinator must also work when an adapter can resume only by opening a fresh process. A known owner is released before its successor starts.

OpenAI's [App Server contract](https://learn.chatgpt.com/docs/app-server) distinguishes thread creation/resumption, turn start/steer/interrupt, and terminal notifications. I would preserve those distinctions inside Lucidity. The [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) continues to own Claude's agent loop and native session behavior. Neither integration needs replacement by a homegrown agent loop.

Errors should carry `scope`, a stable code, retry policy, and native detail. A thread conflict is scoped to that conversation. A missing model is scoped to the selection. A filesystem failure belongs to the workspace. Only authentication and provider-wide allowance/runtime evidence should change account readiness. Catalog refresh should preserve the last known successful authentication while checking, rather than temporarily disabling Send. Fresh authentication success still proves nothing about remaining inference allowance.

The queue should include a reason and blocker, such as “Waiting for Worker 1,” with navigation and appropriate stop/steer controls. The transcript reducer consumes the same ordered events after a cold launch or live delivery. A provider switch is a recorded handoff with a new binding and explicit transferred context; it preserves the conversation, workspace, queued-message policy, and draft. It does not pass a native session ID across providers.

Workspace preparation, provider execution, and result/checkpoint collection need separate outcomes. An explicit review mode should use read-only tool policies and avoid an unnecessary full-tree checkpoint. For writable work, failure to create a reliable baseline must not silently waive protection of existing changes. Post-run checkpoint failure must be visible without throwing away the agent's completed answer. Current `turnChanges()` failure becomes an empty diff (`runCodeTurn.ts:295`), which can falsely look like “no files changed.”

Diagnostics should report delivery and execution separately. Every bundle should focus on the selected conversation/run and include its parent, blocking run, owner generation, effective SDK/runtime versions, effective model, provider turn, lifecycle transitions, and structured error. Retention expiry must be distinguishable from “never accepted.” Bounded provider stderr and protocol metadata can be recorded after redaction; credentials and full process arguments should never be dumped. The current discarded Codex stderr makes runtime failures harder to explain.

## Opus 5.5 and runtime upgrades

I queried the installed Claude adapter's catalog without sending an inference prompt. SDK `0.3.267` returns `opus[1m]` and `default` resolving to `claude-opus-5[1m]`; neither resolves to Opus 5.5. This is a reproducible runtime/catalog gap. Anthropic documents the exact model ID as [`claude-opus-5-5`](https://platform.claude.com/docs/en/models/opus-5-5/overview).

The npm registry returned Claude Agent SDK `0.3.287` and Codex `0.160.0` as latest on October 2. The installed pins are `0.3.267` and `0.153.4`. These are upgrade candidates, not validated replacements. Upgrading the standalone CLI would not upgrade Lucidity's bundled runtime.

I would upgrade each provider separately, run the existing pin checks, regenerate Codex protocol types from its exact binary, and exercise catalog discovery, real tool permissions, interruption, resume, steering, and reconnect. The Claude acceptance check must explicitly show Opus 5.5 in this account's catalog and complete a short turn with it. Official API availability alone does not prove subscription access through the installed SDK. The picker should show the resolved model version as well as an alias so “Opus” cannot hide which generation runs.

## How I would land it

I would begin with the incident chain, in focused commits, then replace the competing ownership paths incrementally. Each step should build and be independently testable. The existing SDK adapters stay throughout.

1. Add one live-run registry used by fleet workers, ordinary chat, pull, approvals, and cancellation. Route worker starts and follow-ups through the same session/workspace admission path. Reproduce the sequence-40 false terminal and active-writer collision before the fix; require one terminal and one writer afterward.
2. Separate thread/workspace errors from provider health, with regressions for busy threads, invalid commands, failed resume, login expiry, and quota. Upgrade the two provider packages in separate changes and validate Opus 5.5 access.
3. Add the transactional ledger and stable conversation bindings. Import existing queue/log/session data without rerunning accepted work. Legacy files remain readable during transition; runs already terminal cannot become pending. Introduce protocol capability negotiation so an older phone cannot corrupt new state.
4. Route fleet work, scheduled work, and ordinary chat through the coordinator. Remove lifecycle decisions from pull and phone callbacks. Preserve direct control delivery so approvals and Stop never wait behind the run they control. Add awaited provider teardown and startup reconciliation.
5. Move the phone to the shared snapshot/event reducer, expose queue blockers and distinct connection/execution state, separate checkpoint outcomes, and replace diagnostic headline selection.

The acceptance scenario is the real failure sequence: start a fleet review, disconnect/reconnect during a tool call, queue a follow-up, switch between the repo and worker screens, stop a queued message, and continue the same provider thread. Run it for Claude and Codex on a native phone. Also interrupt/restart the daemon during an approval and immediately after a tool side effect; neither case may silently rerun work. Inject a full disk at admission, during an event append, and at final checkpoint. Test an unreadable unrelated file in explicit review mode, a failed writable baseline, expired logs, duplicate commands/events, and a late terminal notification.

The installed-code reproductions confirm the diagnosis, but they do not replace these acceptance checks. The redesign and upgrades remain unimplemented in this investigation commit.
