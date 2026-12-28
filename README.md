# Lucidity

> Your personal assistant. The interesting part is what happens when two of them meet.

[![License](https://img.shields.io/badge/license-Commercial-blue)](LICENSE) · [lucidity.build](https://lucidity.build/)

**Status:** Active development, building in public. Some of what's described below works today; some is documented design that hasn't shipped yet. See [Shipped](#shipped) and [On the roadmap](#on-the-roadmap) for the honest split.

See the [changelog](CHANGELOG.md) for release history and changes awaiting release.

Internal development uses `dev` for feature integration and `main` for verified
release batches. See the [development and release workflow](docs/development-workflow.md)
before opening PRs, merging or publishing.

**Company pilot:** mobile **0.2.0 (1180)** and computer agent **0.3.0** are available
for a small supervised trial. New Android testers will use Google Play internal
testing once its first release is enabled; APK sharing is no longer the pilot route. Start with the [teammate setup guide](docs/company-pilot.md)
and [readiness checklist](docs/pilot-readiness.md), including the remaining Android,
Windows, and production-authentication work.

---

## What Lucidity is

A personal assistant — named **Lucid** by default — that runs on your hardware and uses the AI you already pay for. Today she manages your life: tasks, projects, milestones, sub-tasks, recurring schedules, and comments, across mobile and web. Talk to her through Claude Desktop, Claude Code, Codex, or Cursor by plugging in the MCP server, or use the apps directly.

That much is shipped. But the productivity app isn't why Lucidity exists.

## The interesting part

The long-term wedge is this: **two people who both use Lucidity don't message each other directly. Their Lucidities do.**

A friend in Tokyo wants to send a long message at 3am their time. A coworker wants to know your earliest free slot. A family member needs the wifi password while you're in a meeting. None of these need to interrupt you — and none of them do. Their Lucidity asks yours; yours responds within the permissions you've set.

This is what makes Lucidity different from a todo app, a chat app, or another AI assistant:

- **Per-relationship trust gradients.** Mom can fetch photos; brother can also fetch files; a friend can only ping urgent.
- **Agent-mediated delivery.** Your assistant decides when, how, and whether to deliver.
- **Async-by-default.** A message sent at 3am in Berlin doesn't wake up Singapore. It waits, and arrives with breakfast.
- **Delegation without disturbance.** Family asks; your Lucidity answers within her grants; you stay focused.

It's not shipped yet. It's where Lucidity is going.

## Tasks today, life-graph tomorrow

Tasks are the entry point, not the destination. The next pillar is a **markdown notes vault you own** — real `.md` files on your device, the way Obsidian works, except the notes link to your tasks and projects and Lucid can read and write them.

- **Files are the source of truth.** A note is a plain `.md` file in a folder; the database is only a derived, regenerable index. If the two ever disagree, the files win.
- **Your notes never have to leave your device.** Most task apps are cloud-by-default; the vault is local-first by design.
- **Agents are filesystem-native.** `claude --print "summarise my notes"` over the folder just works — the folder _is_ the API.

A note linking to a note linking to a task linking to a project _is_ the life-graph. That's the direction. (Design stage — see the roadmap.)

## What Lucidity isn't

- **Not another agent runtime.** OpenClaw exists. Lucidity integrates with it; she doesn't replace it.
- **Not another AI subscription.** Bring your own Claude Pro/Max or ChatGPT Plus/Pro plan. Lucidity sells context, not inference.
- **Not a chat layer on someone else's app.** Own UI only — third-party channels are someone else's game.

## A note on dogfooding

Lucidity's own roadmap, milestones, and bug list live inside Lucidity. The author uses her daily. The project uses her daily. Nothing in this README is productivity advice from someone with a Notion template — it's the system running this project.

## Shipped

- Task management across mobile, web, and API
- Projects, milestones, comments, recurring tasks, sub-tasks
- Inline task and project creation, swipe gestures, drag-to-reorder
- Native bottom tabs (Today, Week, Search)
- Optimistic updates, dark mode, keyboard handling
- Clerk auth + API key auth
- Published CLI, local daemon, and MCP server (`@opencorelabs/lucidity`) for BYOAI
- Optional computer setup on iOS and Android; core mobile data uses the hosted API
- Web app with Kanban, theme toggle, settings _(being superseded by a desktop app — see roadmap)_

## On the roadmap

- Markdown notes vault — files-as-truth `.md` files, wikilinks, and a notes ↔ tasks graph (the life-graph)
- Desktop app (Tauri/Electron) — direct vault access; runs the daemon in-process and hosts the CLI; supersedes the web app
- `lucidity` CLI over the vault
- Daily briefing (pull via MCP)
- Server-side scheduled actions (paid tier)
- Agent-mediated comms with trust gradients
- Bring-your-own-sync (iCloud / Google Drive / Git), plus hosted vault sync (Pro)
- Push notifications and reminders
- Offline-first sync

## Remembering decisions across conversations

Claude and Codex share source-linked recall in private Code and Ask Lucid chats, including voice entry, fresh chats and provider switches (LUCI-530). The paired computer searches saved Code conversations and timeline topics, reads live projects, milestones, tasks and comments, and retrieves downloaded notes and corrected journal entries. Example questions:

- “Why did we decide to keep Lucidity’s architecture instead of adopting Pi Durable?”
- “Did we agree to add semantic search, or were we only exploring it?”
- “Where did we leave this project, and what should happen next?”
- “This old conversation says the task is blocked. Is that still true?”
- “Find the original message where I said project descriptions and comments should be part of memory.”
- “I mentioned an idea in my journal. Did we later discuss it or create a task?”
- “I’m switching from Claude to Codex. Which decisions and unfinished work should this chat pick up?”

The code-chat timeline links topics and decisions to original messages. Current task and project records determine current status; dated conversations explain the history. Answers should cite their evidence, distinguish explicit reasons from interpretations, and say when a source is unavailable. A recorded choice alone does not establish why it was made. Suggested next steps remain recommendations. For example, “keep our architecture and borrow useful ideas” establishes the choice; it does not establish a reason such as cost unless a source actually says so.

Use **Settings → Memory**, or ask “What do you remember about my preferences, and where did that come from?”, “Correct my working-hours preference to afternoons”, or “Forget that preference.” Memories have explicit/inferred/unknown provenance, source revisions, personal or project scope, and correction history. Project-scoped memories remain private to their owner. Forgetting suppresses learned facts and their supporting conversations in recall and timelines; it preserves original chats and cannot remove context already sent to a provider. Start a fresh chat after forgetting previously supplied context. See [storage, import, export and forgetting rules](docs/memory-storage.md).

Coverage is explicit: conversation search currently indexes completed **Code** turns on the paired computer, including archived worktrees; Ask chat history and external provider history are not imported. Use repository IDs for Code history and project IDs for live task context—matching names do not create an association. Notes must be downloaded, and the original computer must be connected to open local sources or manage memory. Shared invocations receive no private recall. Automatic context is bounded; tools can retrieve more, and live project search paginates candidate tasks. This checkout contains the implementation; installing a compatible daemon and mobile build is required to use it on a phone.

Production retrieval uses SQLite full-text search. The [local semantic-search evaluation](docs/evaluations/recall-semantic-decision.md) is complete, with adoption deferred: the tested candidate improved one paraphrase at the cost of more irrelevant evidence. [Provider evaluation results](docs/evaluations/recall-provider-evaluation.md) include actual answers, latency, context size and limitations; source citations improve inspectability but do not guarantee perfect model interpretation.

## Architecture sketch

Three transports, same prompt builders:

```
buildBriefingPrompt(userId) → { messages, tools, schema }
                  │
        ┌─────────┼─────────────────────┐
        ▼         ▼                     ▼
    MCP tool  Local daemon         Server endpoint
    (free)    (free, BYOAI)        (Pro tier — price TBD)
              Claude Agent SDK     Hosted provider
              / Codex App Server
```

- **Free / self-host**: MCP + local daemon on your always-on hardware (Mac mini, VPS, Docker host). Uses your existing Claude or ChatGPT subscription.
- **Pro tier** (price TBD): Lucidity-hosted always-on agent for users without local always-on infra.
- **Clients**: mobile, a desktop app, and a `lucidity` CLI. Lucidity Build connects to the same paired daemon as mobile: execution, worktrees and provider sessions stay on that computer while macOS and Windows clients resume the saved work. Desktop sign-in is required.

## Connect your AI (BYOAI)

The MCP server (`@lucidity/mcp-server`) exposes your tasks, projects, milestones, and today/week views to any MCP-capable client — Claude Desktop, Claude Code, Codex, Cursor. You bring the AI plan you already pay for; Lucidity brings the context.

With Node.js 22 or newer, install Lucidity and open guided setup:

```sh
npm install -g @opencorelabs/lucidity@0.3.0
lucidity setup
```

Sign in at `lucidity.build`, approve this computer, and choose an authenticated provider.
Select **Use Lucidity in Claude Code**, **Use Lucidity in Codex**, or both. These are
independent choices: each app keeps its own account and subscription, and no token
copying is needed. Open a new session in each chosen client after setup.

Already connected your computer? Run `lucidity setup-mcp claude codex` to register
both clients, or omit one name to choose a single app. Existing client settings are
preserved; conflicting Lucidity entries are reported for you to review.

See [automatic setup and recovery](docs/automatic-client-mcp.md),
[guided computer setup](docs/guided-computer-setup.md), and the
[package guide](npm/README.md). Claude Desktop and other MCP clients use the
[manual configuration](npm/README.md#manual-setup-for-other-mcp-clients).
Development and self-hosted setups are covered in the
[source MCP guide](packages/mcp-server/README.md).

## Tech stack

<details>
<summary>Expand</summary>

| Layer        | Technology                              |
| ------------ | --------------------------------------- |
| Mobile       | Expo (React Native), Expo Router v6     |
| Web          | TanStack Start + TanStack Router (Vite) |
| Backend      | Hono on Node.js                         |
| Database     | PostgreSQL (Neon) + Drizzle ORM         |
| Server state | TanStack React Query                    |
| UI state     | Zustand                                 |
| Styling      | NativeWind (Tailwind for RN)            |
| Auth         | Clerk + API keys                        |
| MCP          | Official MCP SDK                        |
| Monorepo     | Turborepo + pnpm workspaces             |

</details>

## Monorepo

```
apps/
  api/        Hono REST API
  mobile/     Expo React Native app
  web/        TanStack Start web app
packages/
  db/                  Drizzle ORM schema + migrations  [Commercial]
  shared/              Zod schemas and TypeScript types [Commercial]
  mcp-server/          MCP server for AI clients        [Commercial]
  eslint-config/       Shared ESLint config             [Commercial]
  typescript-config/   Shared tsconfig                  [Commercial]
```

## Development

```bash
pnpm install
pnpm dev          # Start all packages
pnpm dev:api      # API server on :3001
pnpm dev:mobile   # Expo dev server
pnpm dev:web      # Vite / TanStack Start dev server

pnpm lint
pnpm check-types
pnpm format
```

The `shared` and `db` packages compile to `dist/` (`tsc`). The dev scripts build them automatically before starting (Turbo's `dev` task `dependsOn: ["^build"]`) and watch-recompile on changes, so a clean checkout needs no manual build step — `pnpm dev` / `pnpm dev:api` just work. Production builds the same way via `pnpm build`.

### Agent skills

The repo pins a set of [Expo agent skills](https://github.com/vercel-labs/skills) in `skills-lock.json` (committed). The actual skill content in `.agents/skills/` is regenerable cache and is gitignored — like `node_modules` vs a lockfile. `pnpm install` restores it automatically via a `postinstall` hook, or run it directly:

```bash
npx skills install   # restore .agents/skills/ from skills-lock.json
```

### Database

```bash
pnpm --filter @lucidity/db db:generate
pnpm --filter @lucidity/db db:migrate
pnpm --filter @lucidity/db db:studio
```

Schema reference: [`packages/db/schema.dbml`](packages/db/schema.dbml)

### Environment

Single `.env` file at the monorepo root. Copy `.env.example` and fill in:
`DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`.

## Licensing

Lucidity-owned code, including the daemon, runtime, shared libraries, applications
and tooling, uses the **Lucidity Commercial License**. Third-party code, fonts,
icons and dependencies retain their own licenses and notices. Previously
published versions retain their original licenses.

Full terms: [`LICENSE`](LICENSE). The [license audit](docs/license-audit.md)
records coverage, preserved third-party terms and release limitations.

## Contact

Commercial licensing, partnerships, or just want to talk: ankit@sejw.al

## Contributing

We're preparing Lucidity for open source. We'll update [the contribution guide](CONTRIBUTING.md) when public pull requests open. Bug reports, feature ideas, and design feedback are welcome.

## Security

For security issues, please don't open a public issue. See [`SECURITY.md`](SECURITY.md).
