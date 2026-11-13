# Local agent handoffs

Agent messaging connects existing Code conversations on one paired computer. It
requires an explicit user request to contact or delegate to another agent. An
agent request or reply cannot grant permissions or independently verify its own
claims. Replies are linked to the original request; the recipient finishes its
turn instead of sending a separate return message.

## Send and await

Use `list_agents` to select an exact target ID and obtain `nextRequestId`.
`send_agent_message` queues behind existing work. Reuse the request ID and the
identical message **and context** after an uncertain response. Changing either
under the same ID is rejected. Keep the ID for reconnect recovery.

`await_agent_message` waits for a persisted `done`, `error` or `cancelled` result.
It defaults to 50 seconds, accepts `timeout_ms` from 0 to 50000, and returns the
current pending status when the timeout expires. Continue useful work before
waiting again. It does not launch an agent, cancel recipient work, or hold update
admission open. Disconnecting the HTTP caller cancels only its wait.

A subsequent await/read returns the saved terminal result immediately, including
after reconnect or daemon restart. No background push subscription or unsolicited
agent turn is created. Reads and waits recheck account and conversation access;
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
The sender requests existing conversation settings and coding defaults; the
messaging tool does not introduce a model override API.

`execution.attempts` records configuration resolved when the provider is about to
run, followed by available runtime confirmation. Provenance distinguishes role
defaults, session affinity/settings, request overrides and workspace overrides.
Queue-time changes and provider fallback can therefore differ from the dispatch
snapshot without rewriting it. The role here is coding. `default` and `auto` are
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
