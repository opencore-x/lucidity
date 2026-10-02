# @lucidity/runtime — Lucid's brain

Stateless, shared core for **Lucid** (Lucidity's personal agent): prompt assembly + the model-executor seam.
Pure and side-effect-light, so it can be driven by the local daemon today and by the API / a desktop app
later. AGPL-3.0.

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
- `ClaudeAgentExecutor`: pinned Agent SDK 0.3.287 and its bundled runtime, with subscription
  authentication, streaming input, cancellation, and tool permissions.
- `CodexExecutor`: pinned Codex 0.153.4 App Server over local stdio, with ChatGPT login,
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
recommended model/effort and upgrade hints. Lucidity's `default` model and `auto` effort settings omit provider overrides;
explicit saved selections are preserved. Recommendations do not implement task-based model routing.

Runtime versions are exact dependencies. `pnpm --filter @lucidity/runtime check-runtime-pins`
checks installed package versions, the version strings logged by the daemon, the bundled Claude
and Codex native executables, and byte-for-byte regeneration of the Codex protocol subset. CI
runs this check without credentials or inference. Global CLI upgrades do not change those binaries.

For an upgrade, change the exact dependency and version constant together, update the lockfile,
regenerate with `node scripts/generate-codex-protocol.mjs`, and run the pin check, typechecks, tests,
and authenticated provider smoke checks. Keep changes reviewable in one PR. Never regenerate
against a PATH-selected Codex. Model availability, shared login state, and provider-side behavior
can still change independently of the local package pin.
