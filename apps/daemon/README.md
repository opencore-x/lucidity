# @lucidity/daemon — Lucid, the local daemon

Lucid is Lucidity's always-on **personal agent**: a small, local, headless daemon that proactively works
your tasks for you. It runs on your own machine using your Claude or ChatGPT subscription,
and reaches you through the phone, native notifications, and terminal chat.

```
cron ─▶ daemon assembles a prompt from your real tasks ─▶ Claude Agent SDK / Codex App Server
     ─▶ Lucid's reply ─▶ delivered (macOS notification) + logged + remembered
```

It's a thin orchestrator (config, scheduler, per-lane queue, run log, delivery, jobs) on top of
[`@lucidity/runtime`](../../packages/runtime) (the stateless prompt/executor "brain"). AGPL-3.0.

## Optional computer connection

Tasks, projects, collaboration and journal storage use the hosted API independently
of this service. The phone's **Connect a computer** screen explains the additional AI
and workspace features, with account-scoped computer name/last seen, provider health,
and per-feature compatibility. The installation UUID is stored in
`~/.lucidity/computer-id`; the authenticated relay persists the latest computer per
account. The protocol advertises actual handlers and workspace permissions.

The daemon writes an acceptance receipt before new AI/clone work. Reconnect retrieves
logged output; it does not rerun an uncertain coding request. A phone may explicitly
save a queued draft for an offline computer and manually review/send it later.
See [behavior, release order and native acceptance](../../docs/optional-computer-validation.md).

The public CLI `@opencorelabs/lucidity@0.4.1` requires Node.js 22+ and includes this
protocol, guided account pairing, and automatic Claude Code/Codex MCP setup. Run
`npm install -g @opencorelabs/lucidity@0.4.1`, then `lucidity setup`; see the
[package guide](../../npm/README.md). The checkout/manual configuration instructions
below are for development and advanced setups. A signed consumer installer is later work.

## Providers and subscription usage

Local recording transcription is a separate optional capability. On an Apple Silicon
Mac, build the Parakeet helper with `pnpm --filter @lucidity/daemon build:speech`.
The mobile computer settings then offers independent speech-model selection. See
[computer speech setup and protocol](../../docs/computer-speech.md).

Claude uses the pinned Agent SDK and its bundled runtime. Codex uses its pinned local App Server
interface, with thread resume, mid-turn correction, interruption, and approval requests.
Chat and coding have independent provider/model defaults; scheduled work uses the coding default.
Existing configuration defaults to Claude, and existing conversations keep their original provider.
Both providers expose their authenticated model catalogs to the phone. Fresh model/effort settings
are `default`/`auto` (provider-managed); saved explicit IDs and efforts remain unchanged. Codex's
recommended model, effort, and upgrade metadata are shown without automatically replacing a saved
choice. Claude's native default entry supplies its current model description and effort capabilities.

API-key credentials are removed from child environments. Codex requires a ChatGPT login, and Claude
uses its subscription login or the configured OAuth token. Authentication/quota failures are surfaced;
there is no automatic switch to API billing or another provider.

Anthropic **paused** the planned June 15 separate Agent SDK credit change. Agent SDK and `claude -p`
usage continue to count against included subscription limits, with no separate SDK charge within
that allowance. API-key billing and optional paid usage are distinct.
[Anthropic's subscription notice](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan).
Codex also consumes subscription allowance. `"reflect": false` reduces scheduled model calls.

## Prerequisites

- **Node 22+** and this monorepo built (`pnpm install` at the root).
- **Claude subscription login** (`claude` to authenticate, or `claude setup-token` for a headless host)
  and/or **Codex ChatGPT login** (`codex login`). Runtime binaries are pinned package dependencies.
- **macOS** for notification delivery + the `install` (launchd) command. Other platforms can still use
  `--deliver stdout` and run the scheduler in the foreground.
- A **Lucidity API key** (`luc_…`) from the app: Settings → API Key.
- Optional: **`terminal-notifier`** (`brew install terminal-notifier`) so notifications show the Lucidity
  name + logo. Without it, delivery falls back to `osascript` (a generic icon).

## Setup

Create `~/.lucidity/config.json` (chmod 600 — it holds your key):

```jsonc
{
  "apiKey": "luc_xxx", // required; from Lucidity → Settings → API Key
  "apiUrl": "http://localhost:3001", // API base URL (default shown)
  "briefingTime": "08:00", // daily briefing, 24h HH:MM
  "chatProvider": "claude", // claude | codex; absent defaults to claude
  "chatModel": "default",
  "chatEffort": "auto",
  "codeProvider": "codex",
  "codeModel": "default", // or choose an explicit ID from the live provider catalog
  "codeEffort": "auto", // or choose a supported effort from the model picker
  "timezone": "Asia/Kolkata", // optional; IANA name (default: system tz)
  "delivery": "macos", // "macos" | "stdout"  (default macos on macOS)
  "vaultPath": "~/.lucidity/vault", // optional; where Lucid's memory files live
  "reflect": true, // optional; update MEMORY.md after each briefing
  "weeklyReview": true, // optional; run the weekly review
  "weeklyReviewDay": "sun", // optional; sun..sat or 0-6
  "weeklyReviewTime": "18:00", // optional; 24h HH:MM
  "chatPort": 4849, // optional; loopback chat-server port
  "repos": [
    // optional; repos Lucid may code in (M7). Empty/absent = coding OFF.
    { "id": "lucidity", "path": "~/Projects/opencore/lucidity" },
  ],
}
```

```sh
chmod 600 ~/.lucidity/config.json
```

## Commands

Jev decision evaluation is available through `lucidity decisions smoke` and
`lucidity decisions evaluate <request.json>`. These explicit commands use Vercel
AI Gateway, independently of subscription chat/coding, and never change tasks.
See [Jev integration and credentials](../../docs/jev-decisions.md). No live route
uses Jev by default.

The `lucidity` command (and the `lucidity-daemon` alias) is the entry point. `install` links it onto your PATH.

| Command                            | What it does                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `lucidity install`                 | Register the macOS LaunchAgent (runs at login, keeps alive), link the `lucidity` CLI, generate the notifier app. Re-run to upgrade/restart. |
| `lucidity uninstall`               | Stop and remove the LaunchAgent.                                                                                                            |
| `lucidity status`                  | Whether the daemon is installed and running.                                                                                                |
| `lucidity chat`                    | Talk to Lucid in your terminal — memory-aware, multi-turn, streamed. Ctrl-C / Ctrl-D to exit.                                               |
| `lucidity --run-now briefing`      | Run today's briefing once, now.                                                                                                             |
| `lucidity --run-now weekly-review` | Run the weekly review once, now.                                                                                                            |
| `lucidity --deliver stdout`        | Override the delivery channel for a `--run-now` (e.g. print instead of notify).                                                             |
| `lucidity` _(no args)_             | Run the scheduler + chat server in the foreground (the LaunchAgent normally does this).                                                     |

## Jobs

- **Daily briefing** (`briefingTime`, default 08:00) — a short, prioritized briefing from your today/overdue
  tasks (`GET /api/tasks/today`), in Lucid's voice. Afterward (if `reflect`), Lucid notes durable facts about
  you into `MEMORY.md`.
- **Weekly review** (`weeklyReviewDay`/`Time`, default Sun 18:00) — a reflective look at the week from
  `GET /api/tasks/week` + `/api/tasks/stats`.

Jobs serialize on a per-lane queue (never two `claude` runs on one lane at once) and append to the run log.

## Interactive chat (lite local gateway)

`lucidity chat` connects to a loopback HTTP/SSE server the daemon hosts on `127.0.0.1:<chatPort>` (token auth
via `~/.lucidity/chat-token`). Each turn streams Lucid's reply; the conversation resumes across turns via
the selected provider, and Lucid sees your persona + memory + a snapshot of today's tasks.
The phone reaches the same local daemon through Lucidity's authenticated room relay.

## Coding in your repos (M7)

Lucid can make code changes in repos on this machine, driven from the phone. **You grant access with the
`repos` allowlist** in `config.json` — a list mapping a short `id` → an absolute path:

```jsonc
"repos": [
  { "id": "lucidity", "path": "~/Projects/opencore/lucidity" },
  { "id": "polaroid", "path": "~/Projects/opencore-x/polaroid" }
]
```

The phone sends only the **`id`** (never a filesystem path); the daemon resolves it to the path from this
allowlist. Only listed repos are reachable — nothing else on the machine is touchable. **Empty or absent →
coding is disabled.**

Each coding turn:

- runs the selected coding provider in the session's **workspace**, with provider-specific permissions
  (below), streaming its tool use to the phone;
- makes local commits according to the workspace behavior below and returns a **diff** to review. (Applying the diff /
  opening a PR from the phone is a follow-up.)

> Auto mode uses Claude's automatic permission handling or Codex's automatic approval reviewer.
> Codex keeps its workspace sandbox and reviews eligible requests to cross that boundary automatically,
> for both new and resumed conversations. Requests forwarded to the phone still need your decision.

### Where a turn works: worktree, or your checkout

Chat and coding messages are sent to the computer immediately. “Queued on computer” means the
daemon saved the message, including attachments, before acknowledging it. It starts follow-ups in
order and resolves the preceding turn's session on the computer, so locking or closing the phone
does not hold up accepted work. The queue also handles removing a waiting message or sending its
text into the current turn; a successfully steered message will not run again as a separate turn.

Pending messages are stored under `~/.lucidity/turns/queue/` and survive a daemon restart. An execution
interrupted by a restart is not automatically repeated, and dependent messages stop with an explanation.
Reopening the phone pulls saved status and results. An older computer without `turn-queue` support
requires an update before accepting these messages; there is no phone-only queue fallback.

By default a repo's session lives in a persistent **`git worktree`** at `~/.lucidity/worktrees/<id>`, on a
`lucid/<id>` branch cut from HEAD. Your real checkout, working changes, and `main` are never touched. The
worktree is kept between turns — it's the session's home, and Claude Code's `--resume` only finds the prior
turn when every turn runs in the same directory. Starting a **new conversation** resets that branch to HEAD,
discarding what earlier sessions committed there.

Pick **in place** from the Code tab's session menu instead (the glass button, under _Workspace_), and the turn
runs in the repo's own checkout, on whatever branch you have live — so Lucid continues from the work you left
uncommitted. Each turn instructs the agent to make focused local commits as coherent changes are completed
and relevant checks pass, including in existing conversations. It reviews the starting changes and stages
only its own paths or hunks, preserving your existing work. Requests to skip or delay commits take precedence;
unfinished changes or edits it cannot safely separate stay uncommitted with an explanation. Nothing is pushed
unless you request it. The daemon also saves a recovery snapshot under `refs/lucid/turns/<id>`; this is separate
from the agent's commits. Worktree turns retain the daemon's automatic commit on completion.
The subtitle under the repo name always names the workspace in play.

The mode is per repo, sticky, and remembered on the phone. A repo you've never chosen for follows the phone's
**Settings → Lucid Coding** default, which ships as `worktree`. Changing that default never moves a session
that's already open — those keep the workspace they started in.

Switching modes always starts a new conversation (the two workspaces are different directories, and the
Claude Code session id doesn't survive the move). Set `"allowInPlace": false` in `config.json` to remove the
option entirely on a machine where Lucid must never touch a working checkout.

An in-place turn carries the branch the phone last showed you. If you've since `git checkout`-ed something
else on the Mac, the turn runs on the live branch and the result flags the change for the phone. The agent
is instructed to inspect the current branch before editing and committing, without switching it to match
stale phone state.

## Where everything lives (`~/.lucidity/`)

```
config.json        your config (chmod 600)
chat-token         local chat-server auth token (chmod 600)
runs/<date>.jsonl  append-only run history (status, duration, cost, delivery)
logs/              daemon.out.log / daemon.err.log (launchd output)
vault/
  SOUL.md          Lucid's persona (seeded from the default; edit to taste)
  MEMORY.md        durable facts Lucid remembers about you (files-as-truth)
  sessions/        per-run transcripts (briefing / weekly-review)
Lucidity.app       generated bundle so notifications show the Lucidity icon + name
```

These are **yours and local** — none of it is committed to the repo.

## Troubleshooting

- **Runtime cannot start** — install workspace dependencies, including optional platform binaries, and rebuild.
- **Subscription login required** — authenticate the selected provider on this Mac; API keys are not a fallback.
- **`No config found` / `"apiKey" must start with "luc_"`** — create/fix `~/.lucidity/config.json`.
- **`Could not reach Lucid…`** (from `lucidity chat`) — the daemon isn't running; `lucidity install` (or run
  `lucidity` in a terminal to host it in the foreground).
- **Notification shows a generic icon** — `brew install terminal-notifier`, then `lucidity install`.
- **Out of quota** — check the selected provider's subscription limits. Consider a smaller model or
  `"reflect": false`. Start a new conversation to use another provider; old threads are never transferred automatically.

## Not included

Phone push (deferred — iOS needs the paid Apple Developer Program), a hosted/Pro executor, and the full notes
vault. See the plan docs for the roadmap.

## Integration validation

See the [validation record and merge checklist](../../docs/agent-provider-integration-plan.md#validation-record-2026-09-10).
Sending while a turn runs offers **Queue next message** or **Correct current turn**. Images use the
normal next-message path. Permission cards offer **Allow once** and **Deny**; stale decisions are rejected.
Live Claude and Codex adapter checks passed. Native device checks with the updated app and daemon
remain required before activation. See the validation record for tested behavior and runtime pins.
