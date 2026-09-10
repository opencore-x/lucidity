# Daemon delivery and Lucidity without a computer

Status: proposal for review, 2026-09-10. The provider integration is in draft PR #322;
this document defines the next delivery work, not a shipped installer or hosted AI service.

## Product decision

Lucidity must be useful as a task/project/journal app immediately after installing it
from either app store. Connecting a computer is optional. Treat the proposed 50/50
split as a planning assumption; measure setup completion instead of gating onboarding
on it. The phone is a complete client of the hosted Lucidity API. The computer adds
agent execution, local files, coding, and scheduled AI work.

Do not require users to know the word "daemon". Call the consumer installation
**Lucidity Desktop** or **Connect a computer**. A small tray/menu-bar companion can
ship before the planned Conductor-like desktop coding UI. Both use the same service.

## What works today, and what needs polish

The current code separates the hosted REST API from the local agent runtime. This
is a source audit, not a completed clean-account device acceptance test.

| Capability                                                   | No computer connected                                          | With a configured, awake computer                        |
| ------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------- |
| Tasks, projects, milestones, comments, search, collaboration | Hosted API; independent of daemon                              | Same                                                     |
| Journal capture, transcript storage, browsing and correction | Hosted API and the existing capture/upload queue               | Same, plus background interpretation                     |
| Existing saved AI output                                     | Readable where already stored/cached; freshness rules apply    | New output can be generated                              |
| Ask Lucid / AI conversation                                  | No agent response                                              | Selected provider runs using its authenticated allowance |
| Spoken AI replies                                            | Requires an AI response; speech playback alone is not an agent | AI response plus device speech pipeline                  |
| Journal extraction / suggestions                             | No new daemon-generated interpretation                         | Daemon processes eligible journal segments               |
| Daily/weekly briefings, attention boards, AI memory updates  | No new daemon-generated result                                 | Scheduled while service and provider are available       |
| Repositories, coding, worktrees, conductor workers           | No local workspace execution                                   | Runs in explicitly permitted workspaces                  |

"Without a daemon" is different from "without internet". Core REST operations still
need the hosted API; do not advertise universal offline editing on the strength of
journal's dedicated upload queue. Likewise, an installed daemon alone does not grant
all AI capabilities: provider login, allowance, supported client UI, tool permissions,
and an available computer are required.

Evidence:

- `apps/mobile/hooks/useTasks.ts`, `useProjects.ts`, and `useJournal.ts` use API
  clients; journal has a durable capture/upload queue.
- `apps/api/src/room/index.ts` bridges agent traffic to a daemon peer. When no peer
  exists it currently replies that the Mac should return "in a few seconds". That
  message is inappropriate for someone who never connected a computer.
- `apps/mobile/hooks/useAttention.ts` preserves cached boards on failure and expires
  stale boards. Keep that behavior; don't present stale advice as fresh.
- `apps/mobile/hooks/useLucidAsk.tsx` uses daemon presence for agent recovery and
  repository discovery. Presence is not a durable record of a paired computer.
- `apps/mobile/components/native/GlobalModelSheet.android.tsx` is currently a
  placeholder. Android provider selection and the rest of AI controls need an
  explicit parity audit; publishing Android does not establish feature parity.

## Required phone experience before public launch

Onboarding should offer **Use Lucidity now** and an optional **Connect a computer**
step. A skipped connection must not leave a warning badge across normal task screens.
Keep account setup and core data access independent of provider authentication.

Represent these states explicitly, using a persisted paired-device record plus live
presence and authenticated provider health. A single `daemonConnected` boolean cannot
distinguish them:

| State                                              | Experience                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Never connected a computer                         | Optional setup card; explain what a computer adds. Core app remains usable.                           |
| Computer paired, currently asleep/offline          | Name the computer and last seen time. Retain drafts and saved output; no promise of automatic return. |
| Computer online, provider needs login or allowance | Explain which provider needs attention; preserve the selected provider and drafts.                    |
| Computer online, agent ready                       | Enable only the capabilities the daemon advertises and the user granted.                              |
| Computer online, update required for one feature   | Gate that feature with a clear update action; keep supported features and core app working.           |
| Phone cannot reach Lucidity's API                  | Show network state separately from computer state.                                                    |

AI entry points should explain availability before accepting a request. Never leave
an unpaired user's first prompt in an endless queue. Text drafts remain editable;
queued execution should be an explicit choice for a paired computer, with a visible
pending state and cancellation. Reconnect must not silently replay uncertain coding
work. Historical output remains available without encouraging a paid/provider fallback.

Acceptance cases: new account with no computer, pairing skipped, paired but asleep,
missing/expired provider login, allowance exhausted, phone offline, old daemon, old
phone, reconnect during approval, and two clients opening the same active turn.
Run core CRUD/journal and AI-state checks on both iOS and Android.

## One service shared by the CLI and future desktop app

```mermaid
flowchart LR
  Phone["iOS / Android"] --> API["Hosted Lucidity API\ncore data + authenticated relay"]
  API <--> Service["Lucidity background service"]
  CLI["lucidity CLI"] <--> Service
  Desktop["Desktop companion / coding app"] <--> Service
  Service --> Providers["Pinned Claude SDK / Codex App Server"]
  Service --> Workspace["Approved repos, worktrees, local memory"]
```

The service owns provider adapters, credentials, sessions, worktrees, turn queues,
approvals, scheduling, persistence and logs. The desktop renderer owns presentation.
Use an authenticated local IPC/loopback interface; keep provider credentials out of
renderer/browser storage. The existing `@lucidity/runtime` and executor boundary are
a useful foundation. `apps/desktop` is currently an Electron auth spike, not a packaged
agent host.

There must be one service instance per user installation. The desktop app detects an
existing CLI-installed service and adopts a compatible instance instead of starting
a second scheduler. Closing a window must not silently kill coding workers; expose
whether background work continues and provide a deliberate stop action.

Before supporting simultaneous phone and desktop control, define client identity,
subscriptions, idempotent control IDs, and approval/turn ownership. The current room
registry arbitrates a phone peer; adding desktop as another phone would cause claims
and evictions. Desktop should use the local service, with commands converging on the
same request-scoped control layer, and the relay should gain explicit multi-client
semantics when needed. An approval is resolved once regardless of which client acts.

## Distribution channels

**Consumer path:** download a signed desktop companion with the service and a supported
Node runtime included. Sign in to Lucidity through a browser/device pairing flow, sign
in to a provider, select optional repo access, and opt into starting at login. No Git
checkout, Node installation, package manager, or hand-edited API key should be required.
Start with macOS, where launchd integration already exists; Windows service lifecycle
and packaging need implementation and validation before advertising support. Add Linux
packages once foreground operation, service integration and dependency handling are tested.

**Developer path:** publish one supported CLI package, preferably `@opencore/lucidity`,
with executable name `lucidity`. The executable name can remain short even though the
npm package is scoped. The desired public flow is:

```sh
# Proposed release interface — not available on npm yet.
npm install -g @opencore/lucidity
lucidity setup
lucidity status
lucidity doctor
```

`setup` and `doctor` are future commands. Current `install` is a macOS LaunchAgent
registration command for an already built/configured checkout; it is not a complete
consumer installer. Do not install a persistent service from an `npx` cache path:
current launchd registration points at the exact Node executable and daemon entry,
so eviction of the cache or removal of a version-manager Node can break the service.
Use a stable managed installation directory. Installation should not register or
start a service implicitly from an npm lifecycle script.

The CLI and signed desktop distributions should carry the same tested service release
and exact provider versions. A future coding-focused desktop product can share that
release and local protocol without renaming the npm CLI or duplicating the engine.

## npm names and reservation

Read-only registry checks during this work:

- `lucidity` is already published at `0.1.2` for an unrelated Electron/live-arts
  project (`lucidogen/lucidity`). Do not make launch depend on acquiring it.
- `@opencore/lucidity` returned an unauthenticated 404. That establishes no publicly
  visible package, not that this account owns the scope or can publish the name.
- `npm whoami` returned `ENEEDAUTH`; no npm login is configured here. Nothing was
  reserved, registered, or published.

The practical reservation is to own the npm organization scope. Confirm ownership of
`opencore` or create it if available; otherwise choose an owned alternative, such as
`opencore-x` after checking it. The GitHub organization does not automatically give
ownership of the matching npm scope. Owning the scope controls package names inside it.
[npm organization scopes](https://docs.npmjs.com/about-organization-scopes-and-packages/),
[creating an organization](https://docs.npmjs.com/creating-an-organization/).

Publish a usable alpha under a prerelease version and a non-default dist-tag after
packaging checks. A README-only placeholder does not solve daemon delivery. Public
scoped packages use `--access public`; the eventual release command can use
`--tag next` while stable stays untouched.
[npm scoped public packages](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/).

After first-package/account setup, configure GitHub Actions trusted publishing for
an explicitly reviewed release workflow and tag, with provenance where supported.
Do not store a long-lived npm token in the app or daemon.
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

## Packaging work required before that alpha

`apps/daemon/package.json` is `private: true` and depends on private `workspace:*`
packages. Running `npm publish` on it today is not a distribution strategy.

Create a dedicated release staging/packaging target. Bundle Lucidity's internal code
with explicit entries for the daemon and MCP server; keep provider SDK/native packages
external and exactly pinned. Ship required persona markdown, icons, MCP entry points,
licenses and notices. Audit `import.meta.url`, `require.resolve`, cwd assumptions and
executable permissions after bundling. In particular `apps/daemon/src/mcp/config.ts`
resolves `@lucidity/mcp-server` at runtime, and the notifier resolves a relative asset.
The staged artifact must resolve both without any monorepo workspace symlinks.

Use a files allowlist; inspect `npm pack --dry-run --json` and then install the actual
tarball into a clean directory/VM with no checkout. Confirm no `workspace:` ranges,
secrets, developer paths or `.env` files; verify optional native dependencies for each
advertised platform. Test `--help`, version/doctor, pairing, startup, MCP, catalog,
agent turn, stop/resume, service restart, upgrade, rollback and uninstall. Preserve user
config/history on uninstall unless the user explicitly requests data removal.

## Compatibility and updates

There are two separate contracts:

1. **Daemon to provider runtime:** exact package/native pins and generated protocol
   types. PR #322 now checks them in CI, without inference. Provider upgrades need
   explicit contract tests and authenticated smoke checks. A source lockfile is not
   a complete published dependency lock; preserve exact runtime/native pins in the
   staged artifact and verify the installed package as part of release testing.
2. **Phone/desktop to daemon:** advertise protocol version and capability flags at
   connection time (`models`, `steer`, `approvals`, `workers`, etc.). Support a documented
   compatibility window; use additive fields where possible. App-store updates and
   computer updates will not arrive simultaneously, so do not require identical app
   version numbers. Older clients should ignore optional additions; newer clients
   must not invoke unavailable features.

Stage updates into a new stable versioned directory, verify the artifact, then activate
when active work can safely finish or the user explicitly stops it. Keep the previous
release and its compatible config/state snapshot for rollback. Prevent simultaneous
npm and desktop updaters from racing; record installation ownership. Protocol rollback
alone is insufficient if persisted state migrated irreversibly. Provider model catalogs
and hosted availability can change even with a locally pinned runtime.

## Suggested implementation order

1. Finish the provider PR's live Claude and native UI validation, then review/merge.
2. Ship the no-computer experience and persisted pairing/provider-health/capability
   states. This is a mobile-launch requirement independent of desktop adoption.
3. Secure an owned npm scope, build the real CLI tarball and clean-install tests,
   implement setup/doctor and stable service installation, then publish an alpha.
4. Deliver the signed companion with browser pairing and service lifecycle/update UI.
5. Build the coding desktop UI on the same service, adding multi-client coordination
   and the worktree/conductor UX. Audit the existing Electron spike before release.

Hosted AI for users without a computer is a possible separate product decision. The
current relay does not execute models. A cloud runtime would require its own hosting,
authentication, usage and pricing design; it is not included by shipping these SDKs.
