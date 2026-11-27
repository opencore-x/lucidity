# @lucidity/runtime — Lucid's brain

Stateless, shared core for **Lucid** (Lucidity's personal agent): prompt assembly + the model-executor seam.
Pure and side-effect-light, so it can be driven by the local daemon today and by the API / a desktop app
later. Lucidity Commercial License (see `LICENSE`).

Prompt builders are pure; adapters own local model processes. Scheduling belongs to the host ([`@lucidity/daemon`](../../apps/daemon)).
The runtime just turns data into prompts and runs them through an executor.

## What it provides

**Prompt builders** (pure — data in, `{ systemPrompt, userPrompt }` out):
- `buildBriefingPrompt` — the daily briefing from today/overdue tasks.
- `buildWeeklyReviewPrompt` — a weekly review from week tasks + aggregate stats.
- `buildChatSystemPrompt` — the system prompt for an interactive chat session.
- `buildMemoryReflectionPrompt` — extract new durable facts after a briefing.

**Executor seam** — the boundary between prompt assembly and the model engine:
- `AgentExecutor`: buffered/streamed runs, active-turn correction, model discovery, and disposal.
- `ClaudeAgentExecutor`: pinned Agent SDK 0.3.332 and its bundled runtime, with subscription
  authentication, streaming input, cancellation, and tool permissions.
- `CodexExecutor`: pinned Codex 0.172.0 App Server over local stdio, with ChatGPT login,
  generated protocol types, thread resume, steering, interruption, and scoped MCP tools.
- `HealthAwareExecutor`: observes authentication and inference failures on the same adapters
  used for interactive and scheduled work. Catalog success leaves allowance unknown;
  successful inference establishes recent availability. Health checks do not run inference.
- `ProviderRouter`: chat/code defaults and provider-bound session handles. Legacy raw IDs belong
  to Claude. A failed resume surfaces an error and preserves the workspace.
- `ClaudeCodeExecutor` remains exported for compatibility; the daemon uses the managed adapters.

Both adapters remove API-key credentials from child environments. Subscription usage limits
still apply; neither adapter silently falls back to API-key billing. Early session events preserve
conversation affinity even when the first turn is interrupted. Tool approvals expire with the turn.

Codex maps `permissionMode: 'auto'` to `on-request` approvals with the `auto_review`
reviewer and a `workspace-write` sandbox, including when resuming an existing thread.
Requests forwarded to Lucidity still require an explicit approval response.

Writable coding sessions inherit the user's configured provider MCP servers,
apps and plugins alongside Lucidity's explicit MCP server. Disabled connectors,
tool filters and approval settings remain in force; Lucidity does not rewrite
the user's provider configuration. Companion sessions, scoped automations,
read-only planning and tool-free/shared requests keep explicit-only integrations.
Connector login or interactive forms still depend on the provider and supported
Lucidity approval UI; enabling inheritance does not complete authentication.

See [integration and validation](../../docs/agent-provider-integration-plan.md). The opt-in
`node --import tsx scripts/smoke-codex.ts` and `node --import tsx scripts/smoke-claude.ts` checks
use subscription allowance and temporary workspaces. The Claude script accepts case names to rerun
individual checks and retains its synthetic fixtures and event report for inspection.

**Memory helpers** (pure) — `parseFacts`, `mergeFacts` (dedupe + recency cap), `renderMemoryFile` for the
files-as-truth `MEMORY.md`.

**Persona** — `loadDefaultPersona()` (the bundled Lucid persona; the daemon lets a vault `SOUL.md` override it).

**API client** — `createApiClient({ apiUrl, apiKey })`, a thin authenticated fetch wrapper for the Lucidity REST API.

## Notes

- The persona/identity is **"Lucid"**; the user-facing product brand is **"Lucidity"**.
- A `memory` seam runs through the prompt builders so the daemon can weave in `MEMORY.md` facts.
- `pnpm test` runs the (zero-dependency, `node:test`) unit tests for the pure builders + memory helpers.

## Model catalogs and runtime upgrades

Both adapters implement `models()` without an inference prompt. Claude supplies its SDK catalog,
resolved aliases, a native default entry, and supported efforts. Codex supplies its catalog plus
recommended model/effort and upgrade hints. Lucidity's `default` model follows the catalog's
recommended model on every turn, including resumes; `auto` effort omits the effort override.
Explicit saved selections are preserved. A missing model or unsupported effort stops before
inference with a settings recovery message, without switching providers. Catalog presence does
not prove subscription entitlement. Recommendations do not implement task-based model routing.

Runtime versions are exact dependencies. `pnpm --filter @lucidity/runtime check-runtime-pins`
checks installed package versions, the version strings logged by the daemon, the bundled Claude
and Codex native executables, and byte-for-byte regeneration of the Codex protocol subset. CI
runs this check without credentials or inference. Global CLI upgrades do not change those binaries.

For an upgrade, change the exact dependency and version constant together, update the lockfile,
regenerate with `node scripts/generate-codex-protocol.mjs`, and run the pin check, typechecks, tests,
and authenticated provider smoke checks. Keep changes reviewable in one PR. Never regenerate
against a PATH-selected Codex. Model availability, shared login state, and provider-side behavior
can still change independently of the local package pin.

`node packages/runtime/scripts/check-provider-updates.mjs` reports each pin's distance
from npm's stable latest tag. More than two stable releases behind, or unavailable
registry evidence, fails the check. `.github/workflows/provider-updates.yml` runs it
weekly against `dev` and supports manual runs; the schedule becomes active when the
workflow reaches the repository's default branch. It writes a run summary, never
changes dependencies, and needs no provider login. Upgrades still follow the review
and smoke-check process above.

## Correction diagnostics

Corrections to an owned turn wait for provider startup before delivery. Cancellation
or shutdown releases that wait without sending the correction. Adapters expose a
local `steeringState(requestId)` snapshot through the daemon's executor wrappers.

The daemon writes one `[steering]` JSON record per provider attempt, with the target
request ID, control ID when available, provider, timestamp, elapsed milliseconds,
lifecycle state before/after, and accepted/not-running/failed outcome. Codex RPC
failures retain the method, numeric error code and rejected/timeout/disconnected
category. Unknown errors remain unknown; raw error messages, prompt text and image
payloads are excluded. A logging failure cannot change correction delivery.

Both providers are checked, so a non-owning provider's `not_running` record is
normal. Correlate the owning attempt with the same request/control ID and existing
`[provider-session]` startup timing. A missing live handle does not by itself
establish whether the turn is finished or still in daemon preparation. Inspect the
turn's queue/event history before drawing that conclusion. Diagnostic records are
local daemon logs, not an additional cloud upload.

Daemons advertise `steer-unavailable-receipt` only when the generic unavailable
response means neither provider owned the target. Desktop composer sends may
queue a new message after that confirmed rejection. Older daemons hide arbitrary
provider failures behind the same message, so their rejections must not trigger
an automatic resend. Timeouts and other uncertain outcomes never trigger it.

## Restart inspection

Adapters expose `recoveryCapability`, `inspect(ref, { cwd, timeoutMs })`, and a
synchronous `onRecovery` callback on executions. The callback persists native
session/thread, turn and process identifiers before execution continues. Tool
events retain native item IDs and outcomes when the provider supplies them.
`inspect` never starts inference or runs a tool.

- Codex 0.172.0 supports `native-turn`: a fresh App Server connection uses
  `thread/read`, matches the exact saved thread and turn, requires a completed
  turn with full items, and recovers its final answer. An active thread, partial
  items, missing turn, timeout, authentication problem or unreadable history stays
  unknown. Native command turns are excluded from this recovery path.
- Claude Agent SDK 0.3.332 supports `completion-receipt`: Lucidity persists the
  successful native result before publishing it. The pinned SDK's session-message
  history does not expose a durable terminal run result, so native history alone
  cannot recover the gap before this receipt. Its inspector explicitly reports
  that limitation. A session ID or partial assistant message is never completion
  evidence.

The daemon wraps ordinary streaming Ask and Code turns in `RecoveryExecutor`.
Structured planning results still require their normal consumer validation, and
host-controlled briefing steps use `SavedWorkflow`. Startup reconciliation happens
under the daemon lease before queue admission. A surviving prior owner/native
process prevents a replacement from starting work. Proven answers flow through the
ordered event log once. Already-terminal uncertain runs retain their original
terminal and receive a linked reconciliation record for review.

Verification on 6 October 2026: runtime regressions and process-kill fixtures cover
both capabilities; live Codex inspection recovered a native answer without a new
inference. Live Claude validation was blocked because `claude auth status` reported
`loggedIn: false` and no configured OAuth token authenticated the SDK. Rerun that
live check after subscription sign-in; this does not authorize API-key billing.
