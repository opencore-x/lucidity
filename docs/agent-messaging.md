# Local agent handoffs

Agent messaging connects existing Code conversations on one paired computer. It
requires an explicit user request to contact or delegate to another agent. An
agent request or reply cannot grant permissions or independently verify its own
claims. Replies are linked to the original request; the recipient finishes its
turn instead of sending a separate return message.

## Send and await

Use `list_agents` to select an exact target ID and obtain `nextRequestId`.
`send_agent_message` queues behind existing work. Reuse the request ID and the
identical message, context, images **and initial settings** after an uncertain response. Changing any
under the same ID is rejected. Keep the ID for reconnect recovery.

An active Orchestrator can use `rename_worker` on a ready direct Worker in the
same repository. Pass the exact `workerId`, `repoId` and `titleVersion` from
`list_agents`, with a descriptive title of up to 60 characters. The receipt
includes the effective title and its version. Refresh the list if a newer title
won. A rename preserves the worktree and any running turn, respects manual
names, and leaves the title eligible for automatic naming on a future assignment.

## Stop a running assignment

An active Orchestrator can use `stop_agent_turn` with `workerId`, `repoId` and
`activeDelegatedTurnId` from a fresh `list_agents` result. The request targets
that exact delegated turn on a direct Worker. Use the same ID after a timeout.
The tool returns `stop-requested` until the daemon records the terminal outcome.
Use `read_agent_message` to confirm what happened and review any partial work.
Detached jobs can outlive the turn.

The first accepted stop keeps its attribution. A saved cancellation can name
the owner, Orchestrator or daemon when that source is known. A generic provider
or connection interruption supplies no actor and can leave the outcome
unconfirmed. An optional reason is limited to 500 characters. Status, linked
replies, and the Worker's next authorized turn carry it as historical data.
Stopping a turn does not schedule a replacement.

## Transfer original screenshots

For work that depends on screenshots, call `list_agent_images` in the source
conversation and pass the selected references in `send_agent_message.images`.
Discovery returns names, media types, source request IDs, image indexes and a
short original prompt excerpt, never the image bytes. It scans the latest 20
turns by default; follow `nextBefore` using `before`, or use `request_id` for an
exact retained turn. Steering images include their own `steeringId` and prompt.

Each image reference has `requestId`, optional `steeringId`, zero-based
`imageIndex`, and an optional caption of up to 500 characters. These IDs identify
the original source, not the new handoff. Select up to six images. The daemon
checks source-conversation access, resolves retained originals and copies their
bytes into the receiving turn before enqueueing it. Captions, names and source
references remain in the attributed handoff. The copy survives queue restart;
cleared or missing sources fail admission. Local paths and descriptions alone
do not transfer an image. Forward only images authorized for this task.

## Teammate requests across computers

The separate Repository Requests flow accepts up to five screenshots with
captions, alongside the prompt. Desktop supports picking, pasting and dropping
images; mobile uses the photo library. The receiving owner previews the images
before approving the request for a worktree. This does not turn a chat @mention
into a repository request or share the recipient's conversation and results.

The authenticated API stores the bounded image payload separately from inbox
metadata. Only eligible sender and recipient accounts can retrieve it; project
membership, sharing and social-block checks still apply. The approval digest
includes the image hashes, order, names and captions. The recipient daemon
verifies the downloaded bytes against that manifest and saves them in the
durable turn. Missing or changed images prevent execution rather than silently
running a text-only request.

The payload allows PNG, JPEG, WebP and GIF, at most 8,000,000 base64 characters
in total (6 MB decoded). Clients prepare resized images before sending. Five
slots leave one attachment slot for long prompts represented as a text file.

Rollout requires database migration `0088_repository_request_images`, the API,
updated recipient daemon and updated clients. Image approvals/delivery require
`imageProtocol: 1`; the daemon advertises `repository-request-images`. Older
clients and daemons continue text-only requests but cannot approve or execute
image-bearing requests. Source changes alone do not activate this behavior or
authorize mobile builds, publication or an installed daemon restart.

## Start with a selected provider

Worktree creation and setup remain separate from starting an agent. After
`create_worktree` finishes setup, find its exact ID in `list_agents`. Only a
ready worktree with `started=false` can accept `initial_settings` on its first
`send_agent_message`:

```json
{
  "provider": "claude",
  "model": "<model ID from list_agent_models>",
  "effort": "<supported effort, or auto>"
}
```

First call `list_agent_models` with `provider: "claude"` or `"codex"` to read
the installed provider's catalog. Discovery makes no inference request.
`provider` is required inside `initial_settings`; model and effort are optional
and inherit defaults for that provider. Omitting the entire object retains the
existing conversation/coding-default behavior. Unsupported models or efforts,
unavailable providers, and overrides for existing conversations are rejected.
Even a failed first turn counts as an existing conversation.

Admission saves the selection before queueing. Execution revalidates it against
the provider catalog and persists model/effort as workspace preferences. This
explicit first turn never falls back to another provider. Exact retries reuse
the saved receipt, including after restart; they do not start another turn.

## Reply turns

When a request finishes, the daemon saves a linked report in the requesting
conversation. While the exchange can continue, the daemon queues one review turn
behind current and already queued work. The turn
stays held behind an interrupted turn that needs review. Its visible text names
the other agent and the request ID, and the provider is told that no person sent
it, that the reply is unverified data and that it grants no permission. The turn
cannot be edited or steered into another turn, and remote clients cannot create
one.

`send_agent_message` no longer offers `continuation`: a turn made that way may not
send, so a model that used it to plan a follow-up could not make one. The daemon
still honours it from older clients, whose single turn carries out that next
action.

No turn is queued when the sender has the finished reply from
`await_agent_message` or `read_agent_message` in its own turn, whether the wait
was still blocked or the request had already finished. If the turn is already
queued but has not started, reading the reply cancels it. A turn that has started
is left to finish. A next action the person authorized is eligible while the
exchange can continue. Nor is a
turn queued when the owner steered the queued message into the recipient's running
turn, or for messages admitted before reply turns existed. If the originating
conversation is unavailable, or Main checkout coding is disabled, the linked
report says so and nothing runs. The record that the sender read the reply is kept
in memory, so a restart delivers the turn rather than dropping it.

## Rounds

Each dispatch records its position and first request ID in `dispatch.chain`.
An automatic turn can admit one follow-up in the same exchange. A reply turn
may follow up only with the replying agent, without a continuation. A person
starting a new turn can open an independent exchange.
Automatic follow-ups run in their own queued turn so the daemon can meter them.
A daemon-generated batch marker after linked work shares the exchange budget
and cannot initiate another exchange.

The daemon counts a novel committed Git tree or a new structured failure
category observed during the worker turn or the automatic turn sending a
follow-up as progress. A Git tree records contents
without commit IDs or timestamps. Provider tool and availability events
supply failure categories when present. Uncommitted edits, undifferentiated
terminal errors and claims about checks or external work remain useful to the
human reviewer and do not reset the guard. A repeated structured provider
failure on the same tree or a return to a visited tree can stop the exchange early.
Three consecutive completed rounds without measurable progress stop it.

Set `agentExchangeBudgetMs` in daemon config to change the per-exchange
budget. The default is 1,800,000 milliseconds (30 minutes). The daemon
charges monotonic elapsed time while automatic execution is active, counting
overlapping turns once. It includes provider and tool waits and excludes
queued time and independent human turns. A restarted daemon closes an
exchange with an unclosed active execution record for review. Older numeric
records retain their round number and begin accumulating measurable progress
and time under the new policy.

A worker delivers a completed assignment in its final reply. The initiating
coordinator can mark the whole exchange `completed` with
`finish_agent_exchange` after reviewing the result. A worker or coordinator
can stop for a blocker or approval. When an exchange stops, the daemon keeps
one linked report for the person and skips further automatic execution.
Cancellation and interrupted execution stop automatic follow-ups as well.
One exception keeps a batch's deferred work: after a `completed` stop, the
queue-empty marker for that batch still runs its full checks and push, without
agent tools. It uses the exchange's remaining time and is skipped if none is
left or an execution from before a restart is still recorded. Every other stop
skips the marker, and a completed exchange accepts no further sends.

## Completion

`await_agent_message` waits for a persisted `done`, `error` or `cancelled` result.
It accepts `timeout_ms` from 0 to 50000 but waits at most 45 seconds, counted from
when the daemon receives the request, so the answer arrives before the MCP
server's 55-second limit. It returns the current pending status when the time
expires. If the computer does not answer at all within the limit, the tool returns
`status: "pending"` rather than an error. Continue useful work before waiting
again. It does not launch an agent, cancel recipient work, or hold update
admission open. Disconnecting the HTTP caller cancels only its wait.

A subsequent await/read returns the saved terminal result immediately, including
after reconnect or daemon restart. Waiting is only for a turn that cannot continue
without the result. Reads and waits recheck account and conversation access;
cleared, archived, removed or differently owned conversations remain unavailable.
Replies are paged at 12000 characters using `nextOffset` and `read_agent_message`.

## Scoped context

The optional `context` argument accepts `projectId`, `taskId`, `commentIds`,
`baseRevision`, `constraints`, `outcome`, `sources` and `coverage`. Each source has
an exact `href`, `authority`, and optional `id`, `revision` and `coverage`. These
are sender-supplied references, not permission grants or server-verified evidence.
Read live tasks/comments and original sources before relying on their contents.
Unknown context fields are rejected rather than silently discarded.

The recipient gets one versioned JSON handoff with request, source and target
identities and the selected context. The complete generated turn must fit the
existing 8000-character limit; oversized briefs fail before queueing. Prefer
references over copied history. Messaging tools return one JSON text content
block, without a second `structuredContent` representation.

Agent turns skip automatic memory and conversation-recall injection. This does
not erase the recipient's existing provider conversation. Coding workflow and
source/authority instructions remain, as do scoped MCP tools for further recall,
memory, task and comment reads. Ordinary user turns retain automatic retrieval.

## Execution receipts

`dispatch` is persisted with queue admission and includes agent attribution,
conversation IDs/revision, timestamp and the configuration resolved at dispatch.
`execution.requested` separates the caller's optional initial settings from the
dispatch resolution. Without an override it reports conversation/coding defaults.

`execution.attempts` records configuration resolved when the provider is about to
run, followed by available runtime confirmation. Provenance distinguishes role
defaults, session affinity/settings, request overrides and workspace overrides.
Queue-time changes and provider fallback can therefore differ from the dispatch
snapshot without rewriting it for ordinary messages. Explicit initial selection
is frozen at admission, revalidated at execution, and cannot fall back across
providers on that turn. The role here is coding. `default` and `auto` are
configuration selections, not confirmed native model/effort values.

Only provider responses populate runtime-confirmed fields. Claude's SDK init
reports a model; effort remains null. Reused queries that do not emit init leave
model unknown. Codex records fresh thread start/resume metadata; retained
connections without a new settings response leave model and effort unknown. Its
later turn/start effort override is not echoed by that response, so explicit turn effort remains null. A provider
session or authenticated connection alone is not proof that inference completed.
Older stored messages may have no dispatch or execution metadata.

## Verification and measurement

Regression fixtures cover durable retries, cancellation, failure, account
revocation, independent database reads, HTTP disconnect cleanup, update admission,
canonical source metadata, preserved user-turn recall and provider selection.
The room/HTTP fixture obtains completion with one discovery, one send and one
await, with no status-poll loop. It then reads the same persisted reply over a
later HTTP request. Scoped-turn fixtures assert zero automatic recall/memory
calls while required instructions and retrieval tools remain available.

These are isolated fixture observations, not measured production latency or token
savings. For a savings experiment, compare matched tasks at the same base revision,
provider/model/effort and dependency-cache state. Sum input, cached input, output,
reasoning, cost and wall time across both sender and recipient, including polling,
review and rework; use equivalent acceptance checks and repeated trials. Report
quality failures as well as medians. Do not add cumulative usage snapshots more
than once or treat cached input as free.

The implementation must be packaged and activated through the normal update
workflow before current clients gain the new tool and receipt behavior. This
change alone does not deploy, restart the daemon or validate live provider output.
