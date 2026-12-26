# @lucidity/daemon — Lucid, the local daemon

Lucid is Lucidity's always-on **personal agent**: a small, local, headless daemon that proactively works
your tasks for you. It runs on your own machine using your Claude or ChatGPT subscription,
and reaches you through the phone, native notifications, and terminal chat.

```
cron ─▶ daemon assembles a prompt from your real tasks ─▶ Claude Agent SDK / Codex App Server
     ─▶ Lucid's reply ─▶ delivered (macOS notification) + logged + remembered
```

It's a thin orchestrator (config, scheduler, per-lane queue, run log, delivery, jobs) on top of
[`@lucidity/runtime`](../../packages/runtime) (the stateless prompt/executor "brain"). Lucidity Commercial License (see `LICENSE`).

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

The public CLI `@opencorelabs/lucidity` requires Node.js 22.13+ and includes this
protocol, guided account pairing, and automatic Claude Code/Codex MCP setup. Run
`npm install -g @opencorelabs/lucidity`, then `lucidity setup`. See the
[package guide](../../npm/README.md) for setup and desktop downloads.

The private daemon workspace mirrors the version in [the public npm manifest](../../npm/package.json).
A checkout build reports that version from its own manifest. Development refreshes
use a separate, content-addressed `<version>-dev-<hash>` installation slot.
Managed releases get their provenance from the signed catalog and verified archive.
The checkout and manual configuration instructions below are for development and advanced setups.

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

Both adapters retain completed conversations for follow-up messages. Claude keeps its streaming SDK query open; Codex keeps its initialized App Server connection. Permissions, model, tools, instructions and process environment must still match. Otherwise the old process closes before the saved conversation resumes. Cancellation and failures close the process; a later explicit message can resume its saved history. No failed prompt is automatically replayed by retention. Claude commands, structured output, isolated requests and turns with ambient tasks close after use.

The default budget remains two idle processes per provider, expiring after three minutes. Active turns are outside that budget. To retain more worktrees, add an optional `sessionRetention` object to `~/.lucidity/config.json` and restart the daemon:

```json
"sessionRetention": {
  "codex": { "maxIdleSessions": 4, "idleTtlMs": 600000 },
  "claude": { "maxIdleSessions": 2, "idleTtlMs": 300000 }
}
```

These are process-count limits, not byte limits; larger conversations and MCP servers use more memory. `maxIdleSessions` accepts 0–32 and `idleTtlMs` accepts 0–3600000. Either value set to zero disables retention for that provider. Omitted values keep their defaults. The daemon emits `[provider-session]` records for starts, resumes, reuse, retention and eviction reasons. Setup `durationMs` ends when the session is ready, before inference; it does not measure answer latency. Records contain IDs and lifecycle metadata, with no prompts, credentials or configuration contents.

Live checks on 29 October 2026 sent two tool-free messages through one PID for each provider and verified that the second remembered the first. Claude SDK 0.3.287 (Haiku) setup measured 3825ms initially and 1ms on reuse; Codex 0.160.0 measured 6838ms and 24ms. These are single smoke checks, not throughput or memory benchmarks.

## The `.lucidity` folder

When Lucidity adds or clones a repository it creates `.lucidity/` at the repository root with a short `README.md`, and lists `/.lucidity/` in the repository's `.git/info/exclude`. The exclude file sits in the common git directory, so every worktree of the repository shares it, and nothing tracked is touched. A repository that already has a `.lucidity` folder, tracked or not, is left alone, and a failure is skipped without an error. Sharing the folder with a team is a choice made by committing it; Lucidity does not do that. Set `"lucidityFolder": false` in `~/.lucidity/config.json` to turn the whole thing off.

Repositories added before this existed are not changed automatically. Run `lucidity repo-folders` once to give every repository this computer knows about the same folder; it reports each one it created or skipped.

API-key credentials are removed from child environments. Codex requires a ChatGPT login, and Claude
uses its subscription login or the configured OAuth token. Summaries, background jobs and safe new
requests automatically try the other provider after authentication or quota failures. Fresh requests
also fall back on recognized connection and service failures. There is at most one alternate attempt;
provider-specific models and session IDs are not carried across. API-key billing is never a fallback.

Existing phone conversations can move with their recorded history after a provider refuses a turn.
Missing or incomplete history keeps the original session. Cancellation, a partially executed turn,
or a failure after output or a tool call does not trigger automatic replay. Saved summaries remain
readable when both providers fail. The old `backgroundFallback` setting is retained for older clients
but always reports `true`.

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

The bundled desktop setup uses `lucidity updates setup CONFIG --app` and a private loopback session. Its `/api/begin` takes the signed-in `accountId` and binds approval to that account and the saved computer ID. `/api/state` includes the saved approval code and account ID when resuming. After a verified disconnect, desktop can also send `replaceConfigHash`, the SHA-256 of the current raw `config.json` bytes. Finish rechecks those bytes and replaces only `apiKey`. The pending approval stays on disk if polling or saving fails, and background start remains a separate step.

Desktop verifies the bundled or retained bootstrap before opening that session. After it verifies the existing computer, `/api/start-background` can start or repair the known updater registration. On macOS it can also migrate an npm LaunchAgent after the authenticated local daemon confirms it has drained. An older LaunchAgent without drain support needs to be stopped after its work finishes. Linux and Windows managed registration use the user systemd unit and scheduled task respectively. Custom standalone registrations and conflicting definitions require manual review.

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
  `GET /api/tasks/week` + `/api/tasks/stats`, plus the past seven days of your journal (up to 12,000
  characters, shared across the days). A private journal is read from the connected `notesPath` vault, as in
  chat; if it cannot be read the review is written without it. The run has no tools.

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

The Code tab keeps **Main** alongside persistent worktrees. Main uses the repository's existing checkout; each additional worktree starts from the fetched remote/default branch and has its own conversation. Worktrees remain until archived. Creating one or finishing a turn does not push, open a PR, merge, or discard files.

Coding turns instruct the agent to make focused local commits as coherent changes are completed and relevant checks pass. It reviews the starting changes and stages only its own paths or hunks, preserving existing work. Requests to skip or delay commits take precedence; unfinished changes or edits it cannot safely separate stay uncommitted with an explanation.

Ordinary messages do not scan or snapshot the repository. `/review` gathers the tracked uncommitted diff on request, labels it as workspace changes, and permits read-only inspection. This diff includes existing edits and does not claim they all came from the agent. Older recovery refs under `refs/lucid/turns/` remain available for manual recovery; new turns do not create them.

Set `"allowInPlace": false` in `config.json` to restrict coding to isolated worktrees.

Code agents can contact another existing Code conversation on the same computer when asked. `list_agents` returns exact identities, repository/worktree paths, provider and activity, plus a `nextRequestId` for a new message. `send_agent_message` uses that ID and the selected target to queue an attributed request behind its existing work. `read_agent_message` retrieves the status and linked reply; reuse the same request ID after an uncertain send. These tools use the local authenticated daemon and do not take the phone's send control. They become available on the next Code turn after updating the daemon.

Messages retain the existing conversation's provider and permissions. An agent request is labelled separately from user instructions, including in recall. Replies are statements by that agent, not independently verified results. The first version has no automatic reply notifications, autonomous exchanges, new agent profiles or cross-computer delivery. Ask, shared task invocations and standalone provider sessions are outside its scope. Archived/deleted worktrees and cleared conversations become unavailable; active turns interrupted by a restart keep the existing review-before-continuation behavior.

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

## Attachment cleanup

The daemon checks its current account's attachment storage at startup and every
six hours. Abandoned uploads expire after 24 hours without upload activity.
Completed video staging copies and generated analysis frames expire after seven days without
use; queued and active turns protect their video caches. Successful upload commands
and video reads refresh activity on disk, including across a daemon restart.

Images, documents and video copies retained by chat do not expire with age. Cleanup
can remove a retained attachment's redundant preview scratch file after 24 hours;
the preview bytes in its manifest remain available. Accepted references are restored
before cleanup starts. Sweeps serialize with uploads, skip unknown records and
symlinked directories, and log counts or error codes under `[attachment-cleanup]`.

This housekeeping is built into the daemon. Adjustable AI cleanup jobs and
suggestions to delete retained files remain deferred in task #592.

## Troubleshooting

- **Runtime cannot start** — install workspace dependencies, including optional platform binaries, and rebuild.
- **Subscription login required** — authenticate the selected provider on this Mac; API keys are not a fallback.
- **"This computer is not connected to Lucidity yet"** means `~/.lucidity/config.json` is missing; run `lucidity setup`. **`"apiKey" must start with "luc_"`** means the file exists but is invalid.
- **`Could not reach Lucid…`** (from `lucidity chat`) — the daemon isn't running; `lucidity install` (or run
  `lucidity` in a terminal to host it in the foreground).
- **Notification shows a generic icon** — `brew install terminal-notifier`, then `lucidity install`.
- **Out of quota** — check the selected provider's subscription limits. Consider a smaller model or
  `"reflect": false`. Safe requests try the other provider. If the conversation history cannot be
  reconstructed or the turn already started, preserve the work and use the explicit provider handoff.

## Not included

Phone push (deferred — iOS needs the paid Apple Developer Program), a hosted/Pro executor, and the full notes
vault. See the plan docs for the roadmap.

## Integration validation

See the [validation record and merge checklist](../../docs/agent-provider-integration-plan.md#validation-record-2026-09-10).
Sending while a turn runs offers **Queue next message** or **Correct current turn**. Images use the
normal next-message path. Permission cards offer **Allow once** and **Deny**; stale decisions are rejected.
Live Claude and Codex adapter checks passed. Native device checks with the updated app and daemon
remain required before activation. See the validation record for tested behavior and runtime pins.
