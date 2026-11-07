# Lucidity Code continuity

Updated 8 November 2026. Live task status belongs to Lucidity parent **#550**.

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
- Next **#556** explicit
  legacy-workspace import, **#557** provider and packaged platform acceptance.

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
observer. Managed-release compatibility still needs desktop integration. No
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
