# Lucidity Build continuity

Updated 11 November 2026. Live task status belongs to the Lucidity task service.

## Code, Tasks and Notes checkpoint

The owner approved replacing the top-left header mark with a compact, rounded
**Code / Tasks / Notes** switcher, inspired by Affinity. Keep the application icon,
existing Code sessions, drafts, terminals and workspaces. Teams is excluded from
desktop. Removing Teams on mobile is still a proposal; do not change mobile here.
Dashboard, Messages, Journal and Automations are outside this first increment.

Milestone **Desktop: Code, Tasks and Notes** is
`01a1c96f-f651-72f7-8cc9-c16999bb4a5d`, project
`019c3705-bee7-7d39-aed8-18bfd0344ae1`. Its work is split into scope **#568**,
Tasks **#569**, Notes **#570**, switcher **#571**, local acceptance **#572** and
later parity/web retirement **#573**. Read live fields before updating status.

Source: branch `wt/opencore-lucidity/01a1c49a-7472-7476-9ddf-3d76a902273c`,
starting at `8e198d6207e8536f9b4184c62a2f9b4e01494565`. Implementation is verified through
`8908ec97`: Tasks service `5c20e855`, Tasks UI `5abd395f`, Notes service
`8773e580`, Notes UI `e24cedc6`, and the integrated shell `8908ec97`.
**#568–#571 are complete.** The switcher retains the mounted Code workbench,
scopes shortcuts to the visible mode, and remembers mode per signed-in account.
Tasks uses the account API with credentials held in main. Notes chooses the
existing local Markdown vault, with account/vault-scoped local draft recovery,
explicit saves, conflict detection, import/export and attachment links.

Local evidence: desktop types, production build, all **48 desktop tests**,
`test:personal` and `test:composer` pass. The personal fixture checks task capture,
failed-draft retention, edits, subtasks, comments, search/completion, mode changes,
Code drafts, note conflicts and recovery after restart or external deletion.
Both fixtures check narrow windows and 130% zoom; the composer fixture also
checks real screenshot drops and image delivery. Evidence is under
`.context/personal-check/`, `.context/composer-check/` and
`.context/desktop-suite.log` in this checkout. Test-only commit `ae20ee1c` waits
for reconnect setup before history measurements and counts transport attempts
when a timeout can occur before the fixture server receives a request.

Next: **#572** packages the clean committed source, checks the actual Mac bundle
with an isolated signed-out profile and relaunches the user's local app. Record
the final package identity and launch result in that live task. No personal
tasks or vault files were used as disposable fixtures. Native Windows/provider/
mobile acceptance remains in **#557**; local fixture checks do not establish it.

The web application stays available. **#573** must audit remaining Board, goals,
attachments, settings, offline, notifications and sharing coverage before any
retirement. Preserve browser sign-in/pairing, public shares and invitations.
There is no authorization to deploy or shut down the web application in this
increment.

## Latest desktop checkpoint

PRs #526 through #536 are merged into `dev`; #536 is `fd75f241`. The later
installation evidence supersedes the no-install statements in the historical
checkpoints below. The paired Mac runs local daemon build `0.9.6-c4e55a6d`, with
pairing, runtime history and prior installations preserved. Its loopback endpoint
serves authenticated reads to the desktop on the same Mac; remote clients and
mutations retain the relay path. Real desktop reads measured 4.9 ms median versus
250.4 ms through the relay, and file listings 74.8 ms versus 1132.6 ms, across five
samples per operation. These are this Mac's measurements, not latency guarantees.

The desktop has quiet background conversation refreshes, image previews, local
file errors, floating global error toasts and corrected native sidebar redraws.
File trees and previews are cached, Git does not block the file tree, and only
visible editor buffers are refreshed. Keychain unlock and a normal signed-in
relaunch passed on 9 November. Tasks #560 and #564 are complete.

Task #565 adds device-local Lucidity Dark/Dracula code themes under Settings →
Appearance (sidebar footer or Cmd/Ctrl+,). Lucidity Dark remains the default.
The choice updates existing editors and diffs without recreating their models;
chat code and the settings preview use the same Monaco palette. The application
shell, typography and spacing retain their existing design. Renderer acceptance
evidence is retained under `.context/themes/` in thimphu.

Remaining parent #550 work is #557: native Windows execution, real Claude
continuity after the provider's organization-policy blocker is resolved, and
physical mobile-device acceptance. The successful Codex handoff used protocol
clients. Public signing/notarization, desktop compatibility catalog publication
and coordinated main promotion remain release work. GitHub billing and required
hosted acceptance remain tracked by open task #549; local builds are not a public
release or passing hosted CI. Read live tasks before resuming these items.

## Contract

The owner approved keeping execution on the paired computer. Mobile, macOS and
Windows connect to the same daemon, workspaces, queues and provider sessions.
Changing devices does not move a checkout or start another provider engine.
Closing a client must not cancel work. Reconnection retrieves output and history;
it must never automatically resend a prompt or another mutation.

Preserve the existing Electron/React/Monaco workbench from
`feat/lucidity-code` at `f19f3fda3b738ca6a74069963f9f182e80976f34`.
That unmerged branch contains the actual coding application. The older desktop
code on dev was a web-auth spike. The old workbench's independent local host and
session store must be replaced by the existing daemon connection.

## Current checkpoint

Branch `ankitsejwal/conductor.build-rust-build` was fast-forwarded to
`origin/dev` at `8936938a`. Keep its name; feature PRs target dev.

- **#551 complete:** observer workspace reads, reusable room client, canonical
  session selection at daemon dispatch. Commits `688834ad`, `8f310dc0`, `d4732fc6`.
- **#552 restored:** workbench dependencies, renderer and sandboxed Electron shell.
  The independent local provider host was not imported. The shell intentionally
  has no workspaces until the authenticated daemon adapter is connected.
- **#553 implemented:** system-browser approval, encrypted main-process credentials,
  the relay observer/controller flow, and a self-revocation endpoint that survives
  pairing-record cleanup. No provider credentials enter the renderer.
- **#554 implemented:** daemon workspace/history adapter, live conversation projection,
  acceptance receipts, queued follow-ups, Stop, approvals, explicit provider handoff,
  and interrupted-turn review. Desktop close/reconnect never starts or cancels a run.
- **#555 implemented:** scoped daemon editor/Git tools and terminal cursor reads,
  plus worktree lifetime and managed-update guards while terminals are active.
- **#556 complete:** explicit import from fixed legacy desktop profiles, original
  worktree paths retained, idempotence/conflict checks, explicit session-memory
  choices, and copy-only recovery of unsaved local drafts.
- **#557 implemented / acceptance remaining:** signed-catalog desktop compatibility,
  immutable packaged build IDs, macOS/Windows packaging, native CI matrix and an
  opt-in real-provider continuity test. Windows native execution and Claude's
  organization policy remain acceptance limits until verified separately.

The user authorized merging the completed feature into **dev** on 8 November.
They also clarified that sign-in must be mandatory. `SignInGate` mounts the
workbench only for an authenticated account and returns to sign-in on sign-out.
This was inspected in Electron with all three transitions; local drafts survive.
The source branch name must remain unchanged.

Fresh evidence for #551: API/shared build passed, 20 relay/policy socket tests,
daemon type check and 79 daemon socket/dispatch/queue tests. The daemon fixture
starts on one UI client, finishes after both disconnect, and continues from the
same saved provider session on the second. Its inference handler is scripted;
this is not real-provider or packaged desktop acceptance.

Fresh #552 evidence: desktop type check and production build passed. An isolated
Electron 42.5.0 profile loaded the actual renderer at `lucidity-code://app`, with
the scoped bridge available and Node unavailable in the page. Inspected capture:
`.context/lucidity-code/restored-shell.png`. This verifies the disconnected
shell; editing and remote actions still require integration acceptance.

Fresh #553 evidence: five desktop authentication/connection tests, 19 relay socket
tests and seven pairing tests against a disposable local PostgreSQL 18 database
passed. Desktop/API type checking and the desktop production build passed.
Inspected `.context/lucidity-code/sign-in.png` from the isolated Electron profile.
The OS encryption boundary is injected in automated tests; real Keychain/Windows
credential acceptance remains #557. The local database and preview were stopped.

Fresh #554 evidence: 12 desktop tests (including real socket transport with a
scripted daemon), 19 relay integration tests, and 21 workspace registry tests
passed. Desktop/shared builds and desktop/daemon type checks passed. The isolated
renderer capture `.context/lucidity-code/conversation.png` uses visual fixture
data; it is not a live-provider screenshot. The actual main-process adapter is
`apps/desktop/src/workbench.ts`. Normal continuation omits cached session/provider
fields so the daemon chooses canonical state at dispatch. Review receipts now
identify accepted continuations in history. Pending file/Git/PTY calls still
were subsequently connected in #555.

Fresh #555 evidence: 14 filesystem/Git tests, three terminal tests (one real PTY
on this Mac), two editor-service tests, 57 dispatch tests, 21 workspace-registry
tests, 19 relay tests and 13 desktop tests passed in focused runs. Desktop build
and daemon/desktop type checks passed. Source imports from the old workbench
were committed separately from the protocol, native dependency, service and UI.
Visual fixture `.context/lucidity-code/editor.png` was inspected with Monaco,
terminal, queue and approvals visible. Local drafts stay in the desktop profile;
saved files, coding history, executable queues and terminals belong to the host.
The daemon now needs pinned `node-pty` 1.1.0; its known macOS helper executable
bit is repaired at first use. Windows PTY/native installation is still #557.

The connection implementation is `packages/shared/src/roomClient.ts`, exported
as `@lucidity/shared/room-client`. Electron supplies the authenticated socket
factory from its main process. It correlates responses, rejects outstanding
requests on disconnect, deduplicates sequenced output, and reconnects as an
observer. Managed-release compatibility now uses a separate desktop connection to the update supervisor and the exact packaged build identity. No
desktop is registered as a replacement daemon. The API self-revocation endpoint
has not been deployed; do not claim production desktop sign-in acceptance.

## Data and validation boundaries

Do not restart the installed daemon or test on live user workspaces. Use isolated
profiles, repositories, runtime databases and sockets. Preserve any existing
`Lucidity Code/host/workspaces.json`, its worktrees, Chromium draft database, and
the historical preview at `/private/tmp/lucidity-code-ui-data`. Import must be
explicit and idempotent; never erase the source data or silently create a fresh
conversation when a provider session cannot be resumed.

The old branch's 691-test and packaged-provider results are historical evidence,
not verification of this migration. Windows execution and packaging remain
unverified. Production deployment, publishing and installed-daemon replacement
have not happened.

Use the repository's pinned `corepack pnpm` (10.28.1), not global pnpm 11. The
workspace initially lacked built shared/runtime dependencies; build dependency
packages before interpreting import errors as regressions. Validation logs and
screenshots for this session are under `.context/`.

## November acceptance and final review

Fresh #556 evidence: 26 importer/registry checks, 58 dispatch checks, observer
policy and 14 desktop checks passed before compatibility additions. An actual
Electron renderer import copied recoverable IndexedDB drafts, preserved both
versions of conflicts and kept every original record. No real profile was imported.

Fresh #557 evidence: 16 desktop tests, eight compatibility-policy tests, seven
update-relay tests, shared/desktop builds and API/daemon/desktop type checks passed.
A local Mac bundle passed sandbox/IPC/signed-out-profile acceptance; the real
macOS safeStorage API encrypted and decrypted synthetic credentials. A Windows
x64 bundle was assembled from the checksum-verified Electron archive. This is
not Windows execution evidence. The native CI workflow retains screenshots and
artifact manifests when it runs.

The opt-in real Codex check passed on 8 November: three requests produced three
executions in one native session across mobile protocol → desktop protocol →
mobile protocol, both UI clients disconnecting, and a daemon/provider restart.
Claude was attempted separately and returned: “Your organization has disabled
Claude subscription access for Claude Code”. No fallback or account change was
made. Native/provider smoke commands are documented in `apps/desktop/README.md`.

Broader local checks passed: workspace type/lint tasks; runtime 267, shared 170,
API 146 unit/socket tests (database suites need their separate fixture), mobile
632 unit tests, MCP 31, decisions 63, notes 12, CI/promotion policy 15, daemon
574 plus 28 crash tests before the final two focused review regressions. The
seven database-backed pairing tests had already passed against the disposable
PostgreSQL fixture. The clean npm archive installation also loaded its actual
native terminal, provider binaries and MCP entry points. Logs are under `.context/`.

Review fixes cover wildcard filenames in Git, retained terminals during updates,
terminal-exit cleanup races, active turns hidden behind more than ten queued
messages, PR base branch names, import modal layout and mandatory sign-in.
Commits remain focused, including separate source/dependency imports. No public
release, API deployment, signed-catalog publication, installed daemon replacement
or live desktop-profile migration has occurred. Managed-host production use needs
those normal release steps; do not call a dev merge a production rollout.

The 8 November layout follow-up puts Files, Changes and Search in a resizable
right sidebar. Worktrees stay left; conversation, file and diff tabs share the
center, with a common terminal below. Old profile drafts and open files survive
the layout change. Desktop types/build and 16 tests passed; the isolated Electron
fixture checked tab state, draft persistence, search/diff navigation, terminal
continuity, sidebar shortcuts/resizing, reload and sign-out at 1480×960 and
1000×650. Captures are in `.context/desktop-layout/`. These remain local fixture
checks, not production or native Windows acceptance.

The next desktop pass, task **#559**, implements the approved Conductor reference. The shell has a compact header and tabs, charcoal conversation/editor surfaces, repository accordions with short Main/worktree labels, a larger transcript without repeated author/time rows, and a more distinct composer with model/effort context. Account/control actions are in the header menu. macOS uses native sidebar vibrancy; Reduce Transparency/high contrast and Windows/Linux retain an opaque background. Mandatory sign-in, file drafts, approvals, queues and terminal ownership stay intact.

`WorkspaceSnapshot.openedCheckouts` separates saved/opened Main conversations from the full repository catalog. A first Main history request can explicitly record navigation with `open: true`; this does not execute code or create a checkout. Mobile sends that flag on the actual initial Main request, before its pagination helper. Registered non-archived worktrees remain visible. Desktop's Open repository dialog retains every configured repository. Older hosts use bounded concurrent history reads to find saved Main conversations and retain unreadable repositories instead of assuming they are empty. Remembering an otherwise empty Main across devices requires the updated API/shared schema, daemon and mobile client; older hosts retain saved conversations plus desktop-local opened entries. No shared close/hide operation was added.

Local evidence: 19 desktop tests, 24 workspace-registry tests, 170 shared tests and 633 mobile unit tests passed, along with affected types/lint and desktop builds. The actual Electron renderer was checked for navigation, repository search, accordion persistence, model access, file/composer draft retention, approval/queue/Stop controls, sign-out, unavailable-host recovery and 100%/130% zoom, including the minimum window. Native Mac and reduced-transparency captures are under `.context/minimal-ui/` in thimphu. The committed [sample-data capture](assets/lucidity-code/2026-11-08/minimal-ui.png) shows the native sidebar material. Windows native acceptance remains #557; the mobile wire change was type/unit checked, not installed on a phone. No daemon replacement or production release is implied by this work.
