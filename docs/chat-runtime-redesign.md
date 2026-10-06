# Code chat runtime redesign

## Restart recovery and review (October 6)

Ordinary Ask and Code turns now save native provider identifiers and successful result
receipts before publishing their answers. Startup performs read-only reconciliation
before queues start. Codex can inspect an exact completed native turn; Claude can
recover Lucidity's saved native result but its pinned SDK cannot prove completion
from session messages alone. Unproven outcomes remain `interrupted_unknown`.
Already-terminal runs retain their original terminal and expose later evidence through
a linked reconciliation record. See [the adapter contract](../packages/runtime/README.md#restart-inspection).

Code turns with uncertain outcomes offer **Review interrupted work**. The review
shows the original request, retained progress or recovered answer, native tool evidence,
expired approvals and current read-only Git status/diff. It includes dirty and untracked
paths without resetting files, branches or worktrees. Current changes can include prior
work and later manual edits; neither a diff nor a clean tree establishes whether an
external action happened.

A continuation requires a new instruction and creates a correlated turn in the same
workspace. The review decision and admission commit atomically; repeated submissions
reuse the same continuation ID. The original prompt and expired approvals are not
replayed. Dependent follow-ups stay visible and held, including through another restart;
they can be removed or rewritten. They do not block independent workers or a deliberate
new continuation. The phone keeps the continuation draft by account and computer.

Validation used real SQLite/Git fixtures and SIGKILL around provider results, file and
synthetic external effects, workflow checkpoints and occurrence admission. The iOS
review screen and production hook/room client passed draft persistence, reconnect,
cold launch, duplicate taps and a backend process kill/restart. The isolated fixture
replaced inference and conversation navigation only; it did not call an external
publication service. Reproduce it with
[the recovery preview](../apps/mobile/scripts/recovery-preview/README.md).

The UI review uses Lucidity's native grouped sections, DM Sans and existing Android
automation controls. Saved evidence expands on demand; the new instruction stays easy
to reach. Workflow progress follows the overall outcome and summary, with readable
status labels and wrapping rows. Both platforms passed light/dark and larger-text
checks. Android additionally passed native keyboard entry, draft retention through
navigation and activity recreation, and exact instruction submission. Dated captures
and device/source details are in [the native design reference](design-references/lucidity-ui.md).

Local validation passed 387 daemon, 226 runtime, 149 shared and 498 mobile unit/SQLite
integration tests, the daemon build, mobile TypeScript/lint and pinned provider/protocol
verification. The repository-wide Android audit retains its pre-existing findings.
GitHub CI jobs could not start because the account's billing or spending limit blocked
them; this is not a hosted CI pass.

Live Codex history inspection passed without another inference. Claude's authenticated
smoke check remains unavailable until subscription sign-in is restored. No deployment
or global daemon replacement was performed.

## Current behavior (October 5)

Main and persistent worktrees now share one Code chat screen, header, composer and both FABs. Switching changes the selected conversation without pushing a route or adding a back button. The workspace menu has New, Worktrees - <repo>, and Repositories sections. Main is first in Worktrees; Choose repo opens the existing repository picker. Each repository remembers its selection on this computer, with Main as the fallback for missing or archived worktrees. Drafts remain with their conversation.

New worktree publishes and selects a local tab before waiting for the computer. Git setup continues in the background; the composer is available immediately. A failed or interrupted setup retains that tab and its draft, and Retry setup reuses its ID. Reconnect and history refresh reconcile it with the computer. Sending before setup finishes still waits for the daemon to prepare that workspace before inference.

Ordinary coding turns no longer create baseline or completion snapshots, stage the repository into a temporary index, or write recovery refs. Focused model-authored commits and persistent worktree files retain the work. Explicit review remains available on demand. Existing recovery refs remain available for manual recovery. This supersedes the snapshot behavior recorded in the October 3 checkpoint below.

Native iPhone acceptance used an isolated relay, real Git worktrees and the production mobile hooks. The new chat was visible within 0.6 seconds with setup deliberately delayed by 15 seconds. Main/Delhi draft separation, per-repository selection, cold restart and the native menu order were checked. The iOS menu uses a fixed-size, non-scrolling scroll host because iOS gives menus in scroll content fixed row order; the installed Expo UI does not expose menuOrder. This prevents Main moving to the bottom when the menu opens upward.

The final checks passed 425 mobile tests, 332 daemon tests, both TypeScript checks, the daemon build and mobile lint (zero errors, existing warnings). Live Codex requests from Main and Delhi used their respective directories and separate transcripts; no automatic recovery refs were created. Archive returned to Main, and the menu was checked in dark and light appearances. The existing Android audit still reports unrelated missing twins and icons; Android native acceptance remains outstanding.

## Completed implementation checkpoint (October 3)

The requested redesign and overnight hardening are implemented in Roseau on `ankitsejwal/claude/codex-sdk-issues`, based on `b77d3fb7`. Last implementation commit: `cf6145a2`. Main checkout remains alongside independent persistent workers, using the existing screen composition and FAB. Work is committed locally. Nothing has been published, deployed, merged, or installed into the user's running app/daemon. The installed global daemon remains `@opencorelabs/lucidity@0.7.0` with its previous runtimes.

### Behavior and architecture

- **Main checkout + Workers:** workers start at the fetched configured remote/default base, even when Main is on a local feature branch. Stable IDs own the worktree, branch and conversation; city names are display names. Workers persist after completion or merge until manual archive. Archive/restore retains dirty files and history. Setup retries retain their reserved base SHA. Existing workers and conversations migrate without resetting files, and Main stays separate from imported worker history.
- **Manual Git publication:** creation and completion never push, open PRs, merge, or tear down worktrees. Requested Git operations remain available through chat. The old fleet planner, lead routing, integration and automatic delivery paths are retired.
- **Durable execution:** SQLite transactions commit command admission, queue receipts, run events and workspace metadata before publication. Duplicate commands are idempotent. Replay cannot kill a live run or reopen a terminal outcome. Disk failure stops admission and settles ownership rather than claiming that output was saved. SQLite's exclusive daemon lease prevents simultaneous owners of one configuration and releases after process death.
- **Shared ownership:** provider-session and canonical-workspace ownership spans preparation, inference, cancellation, awaited SDK/process teardown and checkpoints. Independent worktrees run concurrently. Stop targets the actual run, waits for acknowledgement, and handles completion winning the race. Shutdown/config restarts drain active requests before replacing the owner.
- **Provider lifecycles:** Claude Agent SDK is pinned to `0.3.287` (native `2.1.287`), Codex to `0.160.0`, with 58 protocol types generated from that exact binary. Opus 5.5 is exposed and verified with live inference. Codex retains up to two completed native session connections for three minutes, reuses only matching workspace/model/tool/permission configuration, and awaits eviction before resume. Failed/cancelled transports close. Claude corrections drain their intermediate results before settling.
- **Recoverable conversations:** Main and workers rebuild history from computer events. Main import/clear is revision-bound, so stale phone caches cannot resurrect a cleared conversation. Live replay, buffered tokens, queue edits, approvals and terminal cursors are deduplicated. Focused workers refresh after hydration and connection readiness, including cold launch. Provider handoff keeps the same workspace and transfers conversation context.
- **Account-scoped phone caches:** Main, workers and diagnostic ledgers are scoped by signed-in account and relay. Late writes retain their original identity; account deletion blocks queued writes. Legacy global files had no owner metadata, so migration binds them once to the first signed-in identity after upgrade and refuses to reassign them later. They are not deleted during migration.
- **Errors and review:** workspace/thread failures do not invalidate provider authentication. `/review` can start a read-only conversation without a full-tree baseline snapshot. Checkpoint failures preserve the answer with an explicit warning. Diagnostics focus on the open conversation and distinguish execution from missing delivery evidence. Unknown outcomes after a crash are never automatically rerun; their review warning and error code survive replay, and they do not offer one-tap Resend.
- **Native polish:** New worker/Workers/Main checkout replace Solo/Squad controls. Long branch headers fit the screen; empty workers explain the next action. Unread worker results and permissions open the correct worker and persist read receipts. Stop stays available through reconnect. An offscreen keyboard event after model-sheet dismissal no longer moves Send underneath the global action button.

### Final validation

| Check | Result and evidence |
| --- | --- |
| Runtime suite | **222 passed**, `.context/overnight-supervisor-runtime.log`. |
| Daemon suite | **327 passed**, `.context/overnight-final-daemon.log`. |
| Mobile suite | **409 passed**, `.context/overnight-final-mobile.log`. Final keyboard-only layout change additionally passed types and native reproduction/verification. |
| Shared suite | **142 passed**, `.context/overnight-final-shared.log`. |
| API relay suite and API types | **44 passed** and type check passed, `.context/overnight-final-relay.log`, `.context/overnight-final-api-types.log`. |
| Mobile types / SDK pins | Passed, `.context/overnight-final-mobile-types.log`, `.context/native-keyboard-types.log`, `.context/overnight-final-pins.log`. |
| Package build and isolated clean installation | Passed after queue/error hardening, `.context/overnight-final-package.log`. Verifies SQLite reopen persistence, provider binaries, Codex RPC, CLI, setup imports and both MCP entry points. Runtime requires Node >=22.13. |
| Final iOS Hermes export | Passed after final layout fix, `.context/overnight-final-ios.log`. |
| Live SDK contracts | Both providers read tools, cancel, resume and steer: `.context/sdk-contract-results.json`, `.context/sdk-steer-results.json`. Retained Codex transport and cancelled-thread resume: `.context/codex-supervisor-results.json`. |
| Concurrent Main + two workers | Actual Claude/Codex runs overlapped and wrote only to their own directories. New worker used origin/main while Main had a separate local commit. Remote refs did not change; dirty-file archive/restore passed. `.context/concurrent-workers-results.json`. |
| Native iOS reconnect and queues | Real Claude worker survived forced disconnect and resumed. Codex queued follow-up completed in order; removing another queued prompt and Stop after reconnect worked. Server history recovered after deleting only the simulator's test chat caches. `.context/native-restored-chicago.png`, `.context/native-worker-queue.png`, `.context/native-worker-stopped.png`. |
| Native permission + crash recovery | A deterministic permission gate used the real AgentControls/relay/mobile path. Its approval survived socket and app restart. Killing the isolated daemon after a recorded file side effect never repeated that effect. Unknown outcomes displayed the review instruction. `.context/native-crash-results.json`, `.context/native-permission-restored.png`, `.context/native-interrupted-work.png`. This does not claim a provider organically requested that interactive permission. |
| Native provider handoff | A simulated Codex sign-in failure exposed Continue with Claude; actual Opus 5.5 then read Chicago's existing file in the same workspace. `.context/native-handoff-results.json`, `.context/native-worker-handoff.png`. |
| Native Send geometry | Reproduced model-sheet dismissal reporting a 311-point keyboard below the screen. After the fix Send ends at y=784 and the global action begins at y=796. `.context/native-keyboard-result.json`. |

The regression coverage includes real SQLite capacity failure, legacy import, failed setup retry, archive/restore, competing ownership, process death, late events, queued cancellation/steering, unreadable review baselines, and checkpoint failures. Android has not had native acceptance: its pre-existing audit reports missing twins/icons and an unrelated export mismatch. No real GitHub PR/merge round trip was performed; remote operations remain explicit user actions.

The historical proposal below also contains optional future work, not claims about this delivery: richer native event metadata, navigation to queue blockers, hosted history mirroring, and reconciliation of external side effects after process death. This implementation reports uncertain work rather than promising exactly-once external effects. Existing automation history remains in its own store, while automation execution shares provider/workspace ownership.

### Environment and resumption

Native acceptance ran in our cloned iOS simulator with Metro 8096 and a loopback relay/daemon on 3098. These used fixture repositories/configuration under `.context/native-acceptance*`; ordinary turns used the actual installed provider SDKs. The deterministic permission/crash gates and simulated provider-health change existed only in that ignored fixture, not product code.

The original `.env.local` state has been restored. Our test Metro, relay/daemon, idb companion and cloned simulator have been stopped/removed. The user's existing Metro sessions, installed daemon, original simulator and worktrees were left intact. Safe regenerable-cache cleanup and removal of our simulator left approximately **6 GiB free**; no user workspaces or personal data were deleted. Screenshots and compact test artifacts remain under `.context/`; the package archive under `dist/npm/` is an unpublished validation artifact.

The startup boiler question was deferred and must not be repeated. No deployment, global installation, PR creation, push or merge is authorized by this checkpoint. Next separately authorized step is release/review of this local implementation, with Android acceptance still outstanding. Primary code entry points: `apps/daemon/src/runtimeStore.ts`, `coding/workspaceRegistry.ts`, `room/client.ts`, `packages/runtime/src/executor/ownership.ts`, `executor/codexSessions.ts`, `apps/mobile/hooks/useFleet.ts`, and `apps/mobile/lib/workerHistory.ts`.

## Original investigation and design (October 2)

I investigated the four October 1 screenshots and both Paper Plane uploads on October 2, 2026. The strongest finding is that reconnect recovery can declare a live fleet worker dead. A follow-up then tries to resume its still-running Codex thread, and that conflict changes the health of the entire provider. I would keep the Claude Agent SDK and Codex App Server, and rebuild Lucidity's execution coordination around one owner for every turn.

The sections below preserve the original diagnosis and proposed boundaries. Source inspected: `b77d3fb7`; file positions describe that revision. Current implementation and validation status are recorded in the checkpoint above.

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

I would put an execution coordinator in the daemon. It owns admission, state transitions, queue dependencies, provider-session ownership, cancellation, and recovery for all callers. The October 2 product direction replaces fleet orchestration with independent, persistent workers, described below. Workers, the existing checkout conversation, scheduled jobs, and personal chat use the same execution contract, with their own permissions and conversation scopes.

```mermaid
flowchart TD
  UI[Phone or desktop conversation view] <-->|Commands and cursor-based events| Relay[Authenticated relay]
  Relay <--> Coordinator[Daemon execution coordinator]
  Jobs[Automations] --> Coordinator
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
| `runId` | One execution attempt. It is distinct from the worker identity; a worker has many runs over its lifetime. |
| `workspaceId` | Registered checkout or worktree, resolved to a canonical path. Provider changes do not recreate it. |
| `workerId` | Persistent user-visible stream of work, linked to a workspace and conversation. Neither a request ID nor a task-service subtask ID. |
| Provider binding | Provider, native session/thread ID, effective model/effort, workspace, and permission/config revision. Native IDs stay in the adapter boundary and daemon ledger. |
| `providerTurnId` / `itemId` | Native identifiers preserved for completion, tool correlation, steering, and debugging. |
| `ownerEpoch` | The daemon supervisor generation holding execution ownership. A new generation reconciles abandoned runs before scheduling another writer. |

One active writer is allowed per provider binding, with a separate lease for a writable workspace. Locking only a request ID is insufficient: two different requests can resume the same native thread. Independent worktrees can run concurrently without holding a repository-wide execution lane. Brief operations on shared Git metadata, such as worktree creation or removal, need coordination without blocking unrelated inference. Resources are acquired together in a consistent order. The coordinator serializes Lucidity's own work; it cannot prevent a separate editor or terminal from changing the main checkout.

## Replace fleet orchestration with persistent workers

The user wants the current visual structure and chat interaction preserved, with Conductor-style independent workspaces beneath them. Keep the word **worker**. Remove the Solo/Squad execution-mode split, automatic fleet planning and delivery, and the board's inferred spawn/steer/answer routing. Selecting a conversation determines where a message goes. Creating another worker is an explicit action in the existing FAB flow.

Confirmed decisions on October 2:

- Each added worker has its own persistent worktree, branch, and conversation. Multiple workers can develop independent features in the same repository at once.
- New worktrees start from the repository's configured remote base, normally its remote default branch, rather than whichever branch happens to be checked out locally.
- A worker remains available after its PR merges, until the user archives it.
- Creating a worker or completing a turn does not push, open a placeholder/draft PR, or merge anything. PR creation and merging happen through the agent when requested in chat, including an already-authorized request to finish and publish the work. Dedicated PR buttons are deferred.
- Keep both existing provider integrations. The worker redesign must not replace the Claude Agent SDK or Codex App Server.

The confirmed choice is to **keep the main checkout alongside isolated workers**. It is useful for continuing local work with existing dependencies, environment, and uncommitted edits. Requiring every chat to create another worktree adds setup and disk use without being necessary for consistent execution ownership. The main checkout and linked worktrees use shared execution ownership. Permit one active Lucidity run per checkout. Isolation remains the right default for each additional independent feature.

The implemented labels are **Main checkout**, **Workers**, and **New worker**. The main checkout's actual branch must remain visible: “Main” names the existing directory and does not promise it is on the `main` branch. Its current branch is not the base for new workers. Switching between Main and a worker selects an existing workspace/conversation; it must not clear context or change an execution mode. City names are display names, while stable IDs own persistence. The existing visual structure is preserved.

Conductor documents a repository containing multiple workspaces, each with its own worktree and branch. New workspaces fetch the configured remote base before branching, independently of the root checkout. This is the part to adopt. See [Conductor's workspace model](https://www.conductor.build/docs/concepts/workspaces-and-branches). Its [workflow](https://www.conductor.build/docs/concepts/workflow) treats review, PR creation, merge, and archive as separate steps. Lucidity should preserve that separation while exposing PR actions through chat.

### Current behavior that must go

These findings are from the inspected source, not an assumption about Conductor or a reproduction of the installed app's current UI:

| Current path | Problem | Replacement |
| --- | --- | --- |
| `coding/conduct.ts:371,385` | A successful initial worker run automatically enters `deliverAndReport()`. That routine attempts a PR, emits `status: merged` even when only opening a PR or returning an error, and removes the worktree. | Completing a run leaves the worker idle or awaiting input. PR status is separate, and the worktree survives. |
| `coding/openFleetPr.ts:99` | The helper force-pushes and invokes `gh pr create`. In this source it does not pass `--draft`; the established problem is automatic publication, irrespective of the draft appearance reported on the phone. | Remove automatic publication from the worker lifecycle. Requested PR operations use normal agent tools and the repository's instructions. |
| `coding/worktree.ts:145` and `coding/runCodeTurn.ts:224` | Absence of a provider resume handle sets `fresh`, removes an existing worktree, and recreates its branch with `git worktree add -B ... HEAD`. | Workspace creation is explicit and independent of chat/session creation. Resume loss, clearing a chat, changing model/provider, and reconnecting never reset files or branches. |
| `apps/mobile/hooks/useFleet.ts` and `lib/fleetStore.ts` | Initial turns and follow-ups use different command paths; phone-local fleet state owns a second copy of worker history. | One command path from the first turn onward, backed by the daemon's workspace/conversation registry and replayable events. Phone storage is a cache and holds unsent drafts. |
| `apps/mobile/app/(tabs)/(code)/index.tsx:402` | A lead classifier guesses whether a board message should create or steer a worker. | The selected worker receives the message. The FAB creates/selects workers explicitly. |

The normal delivery path already attempts one PR per worker. The old `fleetIntegrate.ts` combined-branch helper is not the normal path inspected here; remove obsolete fleet code based on its call graph, without assuming that helper explains the current incident. Task-service workers used for scheduling are a separate concept and are outside this replacement.

### Workspace ownership and lifecycle

The daemon stores repository ID, computer ID, workspace ID, canonical path, workspace kind (`checkout` or `worktree`), worker/conversation IDs, base ref and creation SHA, current branch, and lifecycle. Provider bindings reference that workspace; native session availability never determines whether it exists. Worker history must survive a phone restart or reinstall and a daemon restart. Start with one conversation per worker; creating a new conversation context in that worker can be supported without recreating its worktree.

Creation is an idempotent command: reserve stable IDs and a unique path/branch, fetch the configured remote base, resolve its commit, create with `git worktree add -b` rather than resetting an existing branch, run configured setup, and mark ready. Track `creating`/`setup_failed`/`ready` durably so a crash or failed setup can be reconciled at the existing path. Do not silently substitute local HEAD when fetch or base resolution fails. Git worktrees share repository objects; they are separate working directories, not full independent clones. Dependencies and build outputs can still consume substantial space, so setup must be deliberate and errors visible.

Creating another worker does not modify the main checkout. Updating a worker from its base is an explicit operation, with conflicts handled in that worker. Merging a sibling PR does not automatically rebase every open workspace. The configured base and creation SHA make the intended comparison clear even when the main checkout is on a feature branch.

Keep workspace lifecycle (`creating`, `ready`, `archived`), run lifecycle, and observed PR status separate. A worker may have no PR, an open PR, or a merged PR while remaining ready. A merged PR does not make later turns invalid or silently reuse that merged PR for new work. The agent can discuss or inspect the existing feature, and establish the appropriate branch/PR when asked for further changes.

Archive is explicit. Preserve conversation history and workspace metadata. Initially it can remove the worker from the active list while retaining its files; physical cleanup is a distinct operation that must preserve uncommitted/untracked work and must never remove the registered main checkout. If archive later reclaims clean worktree files, restoration must retain the branch/base association and recreate the stable provider working directory. Do not infer permission to discard changes from the fact that a PR merged. Active runs must finish or be cancelled and released before physical teardown.

Migrate existing workers by discovering their recorded paths and Git worktree/branch registrations, importing history and native bindings, and retaining old IDs as lookup aliases. Existing `merged` status is not proof of a GitHub merge. A missing worktree after old automatic delivery requires reconciliation against its surviving branch and PR, not a fresh branch from today's base. Preserve old phone records until import is acknowledged; use protocol versioning so an old client cannot trigger removed auto-delivery or reset behavior. Adopt existing files rather than replaying prompts or deleting old worktrees.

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

The npm registry returned Claude Agent SDK `0.3.287` and Codex `0.160.0` as latest on October 2. The installed pins at investigation were `0.3.267` and `0.153.4`. The candidates have since been upgraded and validated in this branch, as recorded above. Upgrading the standalone CLI would not upgrade Lucidity's bundled runtime.

I would upgrade each provider separately, run the existing pin checks, regenerate Codex protocol types from its exact binary, and exercise catalog discovery, real tool permissions, interruption, resume, steering, and reconnect. The Claude acceptance check must explicitly show Opus 5.5 in this account's catalog and complete a short turn with it. Official API availability alone does not prove subscription access through the installed SDK. The picker should show the resolved model version as well as an alias so “Opus” cannot hide which generation runs.

## How I would land it

I would begin by stopping the unwanted worker side effects and fixing the incident chain, in focused commits, then replace the competing ownership paths incrementally. Each step should build and be independently testable. The existing SDK adapters stay throughout. These are implementation boundaries, not one large rewrite commit.

1. Remove automatic worker push/PR creation and worktree teardown; stop treating delivery as a merge. Keep explicit chat-requested Git operations available. Verify that finishing a turn or merging a PR leaves the worker usable.
2. Add one live-run registry used by existing worker paths, ordinary chat, pull, approvals, and cancellation. Route worker starts and follow-ups through the same session/workspace admission path. Reproduce the sequence-40 false terminal and active-writer collision before the fix; require one terminal and one writer afterward.
3. Separate thread/workspace errors from provider health, with regressions for busy threads, invalid commands, failed resume, login expiry, and quota. Upgrade the two provider packages in separate changes and validate Opus 5.5 access.
4. Add the durable workspace registry and explicit creation lifecycle. Decouple provider resume from worktree creation/reset. Resolve and fetch the configured remote base; register the main checkout and import existing worktrees without moving them or overwriting branches.
5. Add the transactional run ledger and stable conversation bindings. Import existing queue/log/session data without rerunning accepted work. Legacy files remain readable during transition; runs already terminal cannot become pending. Introduce protocol capability negotiation so an older phone cannot corrupt new state.
6. Route independent workers, scheduled work, and ordinary chat through the coordinator. Remove lifecycle decisions from pull and phone callbacks, then retire the fleet planner/lead/delivery paths and their unused code. Preserve direct control delivery so approvals and Stop never wait behind the run they control. Add awaited provider teardown and startup reconciliation.
7. Move the phone to the shared snapshot/event reducer and workspace selection in the existing FAB. Remove Solo/Squad mode switching while preserving screen composition. Expose queue blockers and distinct connection/execution state, separate checkpoint outcomes, and replace diagnostic headline selection. Add explicit archive and restoration without automatic PR-related cleanup.

The acceptance scenario is the real failure sequence: start a worker review, disconnect/reconnect during a tool call, queue a follow-up, switch between the repo and worker screens, stop a queued message, and continue the same provider thread. Run it for Claude and Codex on a native phone. Also interrupt/restart the daemon during an approval and immediately after a tool side effect; neither case may silently rerun work. Inject a full disk at admission, during an event append, and at final checkpoint. Test an unreadable unrelated file in explicit review mode, a failed writable baseline, expired logs, duplicate commands/events, and a late terminal notification.

Workspace acceptance adds two workers plus the main checkout in one repository: run them concurrently, confirm each new worker starts at the fetched configured base even when the main checkout is on another branch, and prove that files and queued follow-ups stay in the selected workspace. Clear context and switch providers without changing the worker's files. Finish multiple turns without creating any PR; explicitly request one PR and merge it while the worker stays available. Reopen the phone and restart the daemon with the same histories and paths. Archive/restore without losing dirty files, and reconcile an old delivered worker whose worktree was removed. A failed setup or interrupted creation must not create duplicate worktrees on retry.

The installed-code reproductions confirm the diagnosis, but they do not replace these acceptance checks. The current checkpoint separates implemented changes and completed validation from remaining native acceptance work.
