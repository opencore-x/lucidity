# Lucidity repository guide

Lucidity Build is a pnpm and Turborepo workspace. [AGENTS.md](../AGENTS.md) is the
shared instruction file. Use this map to find code, and use package manifests and
the current workflow files to confirm commands and versions.

## Apps

| Workspace | Responsibility |
| --- | --- |
| [`apps/api`](../apps/api) | Hono API, authentication, room relay, public pages and download discovery. |
| [`apps/daemon`](../apps/daemon) | Computer agent, Code sessions and worktrees, local automation, pairing and managed updates. |
| [`apps/desktop`](../apps/desktop) | Electron Desktop app, paired computer setup, installers and app updates. |
| [`apps/mobile`](../apps/mobile) | Expo Router app for iOS and Android, mobile task sync and native modules. The Watch app lives here too. |
| [`apps/web`](../apps/web) | React and Vite web app. |

## Packages and operations

| Path | Responsibility |
| --- | --- |
| [`packages/db`](../packages/db) | Drizzle PostgreSQL schema, queries and migrations. |
| [`packages/shared`](../packages/shared) | Shared schemas, protocol and validation code used by the API and clients. |
| [`packages/runtime`](../packages/runtime) | Agent execution interfaces, provider integration and prompts. |
| [`packages/mcp-server`](../packages/mcp-server) | Lucidity MCP tools and API integration. |
| [`packages/notes`](../packages/notes) and [`packages/decisions`](../packages/decisions) | Shared domain libraries. |
| [`packages/eslint-config`](../packages/eslint-config) and [`packages/typescript-config`](../packages/typescript-config) | Workspace lint and TypeScript configuration. |
| [`npm`](../npm) | Public CLI and daemon package metadata and installation docs. |
| [`infra`](../infra) and [`.github/workflows`](../.github/workflows) | Production service configuration, CI, protected deployments and release jobs. |
| [`scripts`](../scripts) and [`spikes`](../spikes) | Repository tooling and reproducible experiments. |

## Development and releases

Follow [development setup](../README.md#development) and
[contributing](../CONTRIBUTING.md). Use the package manifest for the command
that owns the change. Several workspace packages export compiled files from
`dist/`. A fresh checkout needs those dependency builds before a direct
consumer invocation. Turbo's development tasks arrange that dependency order.

Route clients through the shared schema and existing authorization logic.
Review API router order when adding fixed paths beside parameterized paths.
Use versioned Drizzle migrations and the
[API migration and deployment procedure](api-deployment.md) for schema changes.

Development builds of the mobile app use `com.lucidity.app.dev` alongside the
store app. Read [mobile build and OTA configuration](mobile-ota-updates.md) for
signing, build versions, runtime compatibility, and checked artifacts.

Use the [development workflow](development-workflow.md) for CI, promotion and
release. Use the [troubleshooting index](troubleshooting/README.md) for
cross-layer failure modes that would otherwise go into startup instructions.
