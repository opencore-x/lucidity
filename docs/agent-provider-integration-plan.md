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
