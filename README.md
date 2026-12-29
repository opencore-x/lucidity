# Lucidity Build

Plan the work. Lead a team of agents.

Lucidity Build brings tasks, projects, and AI coding chat into one workspace. Give Claude or Codex a goal, run agents in parallel, and review their changes alongside the plan.

[Download for Mac or try the Windows preview](https://lucidity.build/#desktop-downloads) · [Join the mobile preview](https://lucidity.build/early-access) · [Read the changelog](CHANGELOG.md)

[![Lucidity Build showing a project, worktrees, a Claude conversation, and a file browser](https://lucidity.build/assets/website/desktop-app.png)](https://lucidity.build/#workspace)

## From the first task to the final diff

- **Plan projects.** Break work into milestones, tasks, and subtasks. Keep due dates, notes, and decisions close to the work.
- **Chat with Claude or Codex.** Work through a plan or a code change in a saved conversation. Pick up where you left off with the project and its decisions in context.
- **Orchestrate agents.** Give independent assignments to workers in separate Git worktrees. An orchestrator can steer a worker as the plan changes and collect results for review.
- **Review in context.** Inspect diffs, read files, and run tests in the terminal beside the conversation.
- **Automate recurring work.** Schedule work on a connected computer and review the results in Lucidity.

## Team collaboration

Share projects with collaborators and discuss the work in task comments. The team experience is expanding with shared chat and coordination around agent assignments, so people can see what’s in progress, hand off work, and review the results together. The broader team chat experience is in development.

## Get started

1. [Download Lucidity Build](https://lucidity.build/#desktop-downloads). Mac builds are available for Apple Silicon and Intel. Windows x64 is currently an unsigned preview.
2. Sign in and connect the computer where you want agents to run. In a desktop build with bundled setup, choose **Set up this computer**. [Computer setup guide](docs/guided-computer-setup.md) · [Windows preview instructions](https://github.com/opencore-x/lucidity-releases/releases/tag/windows-tester)
3. Choose Claude or Codex, open a repository, and start a conversation or create an orchestrator and assign its first worker.

The paired computer runs the agents and holds the working copies and provider sessions. Lucidity Build uses the provider account you connect. If you want to follow work away from your desk, iPhone, iPad, Android, and Apple Watch access is starting with previews. [Join the mobile preview](https://lucidity.build/early-access)

## Connect your AI tools

The standalone npm package includes the daemon, CLI, and MCP server. Use Node.js 22 or newer for standalone setup.

```sh
npm install -g @opencorelabs/lucidity
lucidity setup
```

Guided setup can register Lucidity’s tasks and projects with Claude Code or Codex. Each client keeps its existing provider account. If your computer is already paired, run `lucidity setup-mcp claude codex` to register both, or specify a single client. Claude Desktop and other MCP clients can use manual configuration. [npm package guide](npm/README.md) · [MCP setup](docs/automatic-client-mcp.md) · [Manual configuration](npm/README.md#other-mcp-clients)

## How the repository is organized

| Path                                                                                    | What it contains                                   |
| --------------------------------------------------------------------------------------- | -------------------------------------------------- |
| [`apps/desktop`](apps/desktop)                                                          | Electron desktop workspace and Git review          |
| [`apps/mobile`](apps/mobile)                                                            | Expo app for iOS and Android                       |
| [`apps/daemon`](apps/daemon)                                                            | Local agent sessions, worktrees, and automations   |
| [`apps/api`](apps/api) and [`apps/web`](apps/web)                                       | Hono API and TanStack Start web app                |
| [`packages/runtime`](packages/runtime) and [`packages/mcp-server`](packages/mcp-server) | Provider integration and MCP tools                 |
| [`packages/shared`](packages/shared) and [`packages/db`](packages/db)                   | Shared schemas and PostgreSQL storage with Drizzle |

The daemon supports source-linked recall across saved Code conversations. See the [memory and storage guide](docs/memory-storage.md) for what is available, where it lives, and how to delete it.

## Development

Use Node.js 22 and pnpm 10.28.1. See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow and open PRs against `dev`.

```sh
pnpm install
pnpm dev:api
pnpm dev:desktop
```

Use `pnpm dev:mobile` or `pnpm dev:web` for the other clients. Run the checks for the packages you change. See the [development workflow](docs/development-workflow.md) for CI and release checks.

```sh
pnpm lint
pnpm check-types
pnpm test
```

For API development, copy `.env.example` to `.env` and configure PostgreSQL and Clerk. See the [database schema](packages/db/schema.dbml) and [release history](CHANGELOG.md) for more detail.

## License and contributions

Lucidity-owned code is available under the MIT License. Third-party code, assets, and dependencies retain their own terms and notices. Previously published versions retain their original licenses. [MIT license](LICENSE) · [License audit](docs/license-audit.md)

Bug reports, feature ideas, and code contributions are welcome. For general enquiries, email [dev@opencore.in](mailto:dev@opencore.in).

## Security

Report vulnerabilities privately through the [security policy](SECURITY.md).
