# Daemon delivery and Lucidity without a computer

Status: updated 2026-09-10. Provider integration PR #322 is merged and authenticated
Claude/Codex live validation is complete. The developer CLI
`@opencorelabs/lucidity@0.1.0` is published (Node.js 22+). The optional-computer
implementation and remaining native checks are recorded in
[optional-computer-validation.md](optional-computer-validation.md). A signed consumer
installer and desktop coding product remain future work.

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
- `apps/api/src/room/index.ts` bridges agent traffic to a daemon peer and reports
  persisted account computer identity separately from live health. Absent-computer
  errors no longer promise an imminent return or automatically retry new work.
- `apps/mobile/hooks/useAttention.ts` preserves cached boards on failure and expires
  stale boards. Keep that behavior; don't present stale advice as fresh.
- `apps/mobile/hooks/useLucidAsk.tsx` uses feature/permission/provider availability
  before new work and retrieves logged output on reconnect. Durable pairing is
  stored by the API, rather than inferred from current presence.
- Android now has a working provider/model/effort sheet. The route audit still finds
  28 pre-existing direct SwiftUI imports covered by a Metro compatibility shim.
  iOS/Android simulator checks now cover optional setup, drafts, provider controls,
  reconnects and core reading; full native CRUD remains pending. See the
  validation record before making Android parity claims.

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

The room now has one controller and explicit read-only phone observers. A second
phone can observe active work without evicting its controller; **Use here** transfers
control. Desktop should use the local service, with commands converging on the same
request-scoped control layer. Define local subscriptions and ownership before adding
simultaneous desktop control; an observer is not another agent engine.

## Distribution channels

**Consumer path:** download a signed desktop companion with the service and a supported
Node runtime included. Sign in to Lucidity through a browser/device pairing flow, sign
in to a provider, select optional repo access, and opt into starting at login. No Git
checkout, Node installation, package manager, or hand-edited API key should be required.
Start with macOS, where launchd integration already exists; Windows service lifecycle
and packaging need implementation and validation before advertising support. Add Linux
packages once foreground operation, service integration and dependency handling are tested.

**Developer path:** `@opencorelabs/lucidity@0.1.0` is now published with executable
name `lucidity`, requiring Node.js 22 or newer. Public registry metadata was checked
on 2026-09-10. The publishing owner reports matching registry/archive integrity,
fresh-cache installation, CLI operation, both MCP entry points exposing 32 tools,
and all 400 package checks passing.

```sh
npm install -g @opencorelabs/lucidity
lucidity --help
```

This existing release does not contain the optional-computer protocol in this PR.
The next service release must package and validate it before activating the new phone
experience. Packaging/publication is owned separately; internal `@lucidity/*`
workspace names need no mass rename. The owned npm scope is `opencorelabs`, superseding
the previous `@opencore/lucidity` proposal.

`setup` and `doctor` remain proposed commands. Current `install` is a macOS LaunchAgent
registration command, not a complete consumer installer. Do not install a persistent
service from an `npx` cache path: launchd points at the exact Node executable and
entry file. Use a stable installation directory and preserve config/history during
upgrade, rollback and uninstall. Installation must not start a service implicitly
from an npm lifecycle script.

Future CLI and signed desktop releases should carry the same tested service and exact
provider versions. Verify each actual tarball in a clean installation: bundled assets,
MCP paths, executable/native dependencies, startup, provider catalog/turns, approvals,
recovery, upgrade and rollback. Provider pin changes in source are not proof that an
already published artifact contains those changes.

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

1. Provider PR #322 is merged; Claude and Codex authenticated checks passed. Complete
   the remaining native UI acceptance before activating the updated service/app.
2. Review the optional-computer implementation, apply its additive database migration,
   and release a compatible service and phone after the documented acceptance checks.
3. Build on the published `@opencorelabs/lucidity` CLI with setup/doctor and stable
   service installation/update support. Coordinate releases with the packaging owner.
4. Deliver the signed companion with browser pairing and service lifecycle/update UI.
5. Build the coding desktop UI on the same service, adding multi-client coordination
   and the worktree/conductor UX. Audit the existing Electron spike before release.

Hosted AI for users without a computer is a possible separate product decision. The
current relay does not execute models. A cloud runtime would require its own hosting,
authentication, usage and pricing design; it is not included by shipping these SDKs.
