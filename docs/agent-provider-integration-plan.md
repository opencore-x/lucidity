# Claude Agent SDK and Codex integration

Prepared 2026-09-10. Covers Lucidity tasks #357 (Claude Agent SDK), #266
(Codex), and #318 (mid-turn steering), with the relevant outstanding worktree
verification from #317 (message queuing).

## Intended result

Lucidity can use Claude through `@anthropic-ai/claude-agent-sdk` and Codex
through its local App Server interface. Both support normal conversation,
coding, scheduled work, streaming, cancellation, and conversation resumption.
Interactive sessions expose steering when the provider's tested behavior
supports it. The phone distinguishes queuing another turn from steering the
current turn.

Provider selection is separate from model selection. Chat and coding can use
different providers; scheduled work follows the existing coding/batch default.
Existing configuration migrates to Claude. Existing conversations remain bound
to their provider, so a settings change cannot send a Claude session ID to Codex.

## 1. Verify the runtime contracts

- Inspect and pin a tested Claude SDK/runtime combination. The local CLI at
  planning time is 2.1.266; choosing a package version still requires checking
  its bundled runtime and options.
- Inspect and pin a Codex runtime/protocol combination. The local CLI is
  0.153.4. Generate TypeScript protocol types from the selected binary.
- Use isolated temporary workspaces for live checks: stream a reply, call a
  harmless tool, send a correction during work, interrupt, and resume after
  restarting the child process.
- Record when Claude accepts additional input, when the model consumes it,
  and whether a new turn is created. Do not label buffered input as steering.
- Verify subscription authentication without dumping credentials or allowing
  an implicit switch to API-key billing. Check model availability in the
  authenticated runtime, including Astra for Codex.

## 2. Introduce the shared session contract

- Preserve buffered `run()` and streamed `runStream()` for existing callers.
  Add an active-session/turn handle for steering, interruption, and permission
  responses, with explicit capability reporting.
- Normalize text, tool activity, completion, interruption, approval requests,
  usage, and provider errors. Preserve provider-specific detail for diagnostics.
- Keep Lucidity conversation identity separate from provider session identity,
  active turn identity, request identity, and workspace identity. Legacy raw
  session IDs resolve as Claude sessions.
- Express permissions and MCP server definitions independently of Claude CLI
  flags. Map policy explicitly in each adapter; a Codex read-only filesystem
  sandbox alone does not restrict mutating MCP tools.
- Move Claude session-store probing behind the Claude adapter. A missing or
  incompatible conversation handle must never imply permission to recreate a
  workspace or delete its branch.

## 3. Migrate Claude

- Implement the Agent SDK adapter with bidirectional input and typed events.
- Preserve persona/prompt behavior, intended project and user settings loading,
  MCP isolation, tool restrictions, image input, reasoning effort, timeouts,
  environment sanitization, and resumed-turn configuration.
- Keep child/session ownership in the daemon: stop releases a turn, shutdown
  disposes owned processes, and dropped phone connections do not destroy work.
- Run existing executor/harness/daemon checks and meaningful adapter contract
  tests before changing the default implementation.

## 4. Implement Codex

- Run App Server as a local daemon-owned child over stdio. Keep Lucidity's
  existing authenticated phone transport as the remote boundary.
- Implement initialization, thread creation/resume, turn start/steer/interrupt,
  streaming notifications, permission responses, and process recovery using
  the pinned protocol types.
- Supply Lucid's instructions and scoped MCP configuration without modifying
  the user's global Codex configuration. Enforce allowed MCP tools independently
  of filesystem permissions.
- Discover available models and reasoning efforts. Expose authentication,
  unavailable-model, quota, and runtime failures clearly.
- App Server documentation carries experimental-support caveats. Record the
  exact tested release and supported features rather than assuming parity with
  every newer documentation example.

## 5. Wire provider choice and steering through the product

- Extend shared config, daemon routing, and existing mobile settings with chat
  and coding provider selection and matching models/efforts. Old clients and
  old persisted configuration continue to resolve to Claude.
- Pin a conversation to its provider. Apply a changed default to new sessions;
  a cross-provider conversation transfer requires an explicit new session and
  deliberate context handoff, not reuse of the old provider handle.
- Preserve the phone's existing queue and its dispatch-time resume resolution.
  Add a separate action to send a correction to the active turn.
- Route steering, stop, and permission replies outside the serialized work
  queue, so they can reach the run they control.
- Acknowledge steering against the expected active turn. Handle completion
  races explicitly; do not silently duplicate a correction as a new task.
- Correlate approvals and input acknowledgements with request/turn IDs and
  integrate them into the existing turn log and reconnect recovery.
- Render permission requests using existing native UI patterns, with explicit
  decisions and cancellation when their owning turn ends.

## 6. Validate and activate

- Run runtime/shared/daemon type checks, builds, relevant existing suites, and
  meaningful new protocol/session tests. Run mobile checks for changed flows.
- Exercise both providers with text, images, scoped MCP, coding, queued turns,
  steering, interruption, resume, process exit, and phone reconnect.
- Specifically prove that a committing coding turn followed by a queued turn
  preserves its worktree and branch. Also cover invalid/cross-provider session
  handles, duplicate control messages, and a late steering/approval reply.
- Verify that conversational restrictions remain enforced and no API-key
  fallback occurs when subscription authentication or quota is unavailable.
- Update stale daemon/runtime documentation and task evidence as implementation
  lands. Treat native device validation and running-daemon activation as
  explicit release steps; a passing source build alone is not an active daemon.

## Billing correction

Anthropic paused its planned separate Agent SDK credit change. Under
subscription authentication, Agent SDK and `claude -p` usage continue to count
against included subscription limits. The SDK migration itself introduces no
separate SDK charge. API-key authentication and optional paid usage remain
distinct billing paths. A correction was added to #266 on 2026-09-10.

Codex also has subscription usage limits. Provider choice and capabilities are
the rationale for integrating it; neither provider should be described as an
unlimited background engine.

## References

- [Claude SDK subscription notice](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- [Claude streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)
- [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk)
- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Codex authentication](https://learn.chatgpt.com/docs/auth)
- [Codex models](https://learn.chatgpt.com/docs/models)
- [Codex pricing and limits](https://learn.chatgpt.com/docs/pricing)

## Validation record: 2026-09-10

Implemented on `feat/agent-providers` in an isolated worktree from `origin/main`.
The existing iPad branch and its uncommitted changes were left alone. The installed
daemon has not been restarted and no app update has been published.

Runtime pins: Claude Agent SDK **0.3.267**, including its matching bundled CLI;
Codex **0.153.4**, including generated App Server protocol types. The Codex TS
SDK's `run` interface lacks the live control surface needed here, so Lucidity
uses the official App Server protocol with a small owned stdio client.

Completed live Codex checks using ChatGPT login and `gpt-6-astra` at low effort:

- Authenticated model/effort discovery, including Astra and its `ultra` setting.
- Text streaming and resuming a thread in a new pinned-runtime child process.
- A shell call and file edit in a temporary workspace; an accepted correction
  changed the resulting file from ORIGINAL to STEERED during the active turn.
- Interruption during a shell call, rejection of a late correction, and resuming
  after interruption with the existing file and conversation intact.
- A real command approval callback, declined without executing the command.
- Scoped MCP: an allowed read returned the fixture value; an excluded write tool
  was unavailable. Only the allowed read appears in the fixture's call log.
- Inline image input: correctly counted the two panels in the existing icon.

The MCP probe initially exposed Codex's separate tool approval setting. Explicitly
allowlisted tools now use `default_tools_approval_mode = "approve"`, after filtering
with `enabled_tools`. Inherited MCP servers/plugins are disabled. This matches
Lucidity's existing MCP preapproval contract without widening the tool list.

Completed live Claude checks after signing in to the renewed Max subscription,
using Agent SDK **0.3.267**, bundled Claude **2.1.267**, and the catalog's Haiku
option for synthetic inference in temporary workspaces:

- Authenticated discovery returned six model entries, including a native `default`
  row with its resolved model, description, and supported effort levels. The phone
  now preserves this metadata instead of replacing it with an empty default row.
- Streaming text, inline image input (two glass panels), and resumption in a new
  SDK child retained the remembered test marker and native session ID.
- Real Write approval callbacks: denial prevented the file; approval created it.
- `priority: now` during Bash interrupted the current tool and applied a correction;
  the resulting file contained STEERED. A correction during the final text stream
  also completed with the corrected answer. Late controls after completion reject.
- Interrupting a short shell command stopped the turn before its following write.
  A new SDK child resumed the same session and read the existing corrected file.
- Scoped MCP allowed the fixture read and denied the excluded write; the server
  call log contained only the read. Missing session handles failed without fallback.

Live validation found two adapter issues that are fixed with regression tests.
Saved subscription logins report `Claude Max` with token-source fields omitted;
that authenticated form is now accepted. A session-local dummy API-key helper
instead reported helper credential sources and remains rejected before any prompt.
The SDK also throws a plain process error on abort; the adapter now translates it
into Lucidity's cancellation or timeout response while preserving unrelated errors.

The cancellation fixture originally used `sleep 60`, which the pinned Claude
runtime rejects before tool approval. It now uses an approved `sleep 4` and
interrupts it after 250 ms. These checks consume subscription allowance; they do
not establish native phone UI behavior or activate the installed daemon.

Automated verification covers both adapters, session routing, interruption,
failed resume, control replay, approval expiry/correlation, early session frames,
phone control acknowledgements, recovery of unsent worker messages after app restart, and a committing coding turn followed by queued
turns in the same worktree (including a provider failure between them).

Local package builds and mobile TypeScript checks pass. Runtime, shared, daemon,
and mobile tests pass: **532 tests** (141 runtime, 43 shared, 225 daemon, 123 mobile).
Direct ESLint on the mobile app reports no errors; existing warnings remain. The Expo lint wrapper hit a local globally installed pnpm version
mismatch, so the same checked-in ESLint configuration was run directly.

Reproducible provider smoke checks (use subscription allowance):

```sh
cd packages/runtime
node --import tsx scripts/smoke-codex.ts
node --import tsx scripts/smoke-claude.ts
```

The Claude script accepts case names to repeat an individual check, for example
`node --import tsx scripts/smoke-claude.ts tool-steer-stop-resume`. It retains
synthetic fixture files and an event report in the printed temporary workspace.

### Merge and activation checklist (updated 2026-09-10)

- [x] Sign in to Claude and exercise text, images, scoped MCP, coding, approval
      allow/deny, interruption, and resume with the pinned SDK.
- [x] Verify Claude `priority: now` input during a tool call and during the final
      answer stream; both completed with the corrected result.
- [ ] On a native device, check provider/model/effort selection, permission cards,
      queue versus correction, draft retention after rejected correction, and phone
      reconnect while an approval or model turn is active. Check the worker screen too.
- [x] Review GitHub CI and merge PR #322 (merge `99048c6d`, reviewed head `b97443ac`).
- [ ] Activate a compatible daemon/app after native acceptance. Merging did not
      restart the installed service or publish a phone update. Early provider
      session events and controls require the updated phone.

Remaining limitations: App Server is pinned to its tested protocol release. Native
phone validation remains pending. Only text corrections are supported; images are
queued as a new turn. API billing and cross-provider history transfer are intentionally absent.

### Follow-up: discovery and upgrade verification

Both providers now return dynamic catalogs through the shared room protocol. Claude
returns resolved alias IDs and effort capabilities; Codex also returns recommended
model/effort and upgrade hints. The picker preserves saved IDs missing from a catalog,
shows discovery errors with Retry, and never invents model versions. Selecting a new
model preserves supported explicit effort or uses the provider recommendation/default.
Fresh settings use `default` model / `auto` effort, which the router removes before
provider calls. Existing explicit settings and legacy coding model/effort are retained.
There is no task-based automatic model routing.

CI now verifies exact installed package versions, daemon version constants, actual
bundled native executable versions, and regeneration of the 33 Codex protocol files.
The check runs without a provider login or inference. Local verification passed with
Claude SDK 0.3.267 / native 2.1.267 and Codex 0.153.4. The upgrade workflow is documented
in `packages/runtime/README.md`.

A new live Codex catalog check returned six models, recommended `gpt-6-astra` and
`medium` effort, and no upgrade hints for this account. One short turn using the
provider-managed model and effort returned the expected `DEFAULT_OK`. This catalog is
account/runtime dependent and is not embedded as application constants.

The no-computer mobile experience, npm namespace findings, release packaging and the
shared service for the future coding desktop app are proposed in
[`daemon-delivery-plan.md`](daemon-delivery-plan.md). They are delivery follow-ups,
not a published npm package or completed consumer installer. Android's model sheet
is still a placeholder and needs explicit parity work before promising Android AI UI.
