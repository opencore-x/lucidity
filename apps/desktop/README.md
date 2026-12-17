# Lucidity Build

Lucidity Build is the Electron/React/Monaco workbench restored from
`feat/lucidity-code` at `f19f3fda`, connected to the same paired computer as the
mobile app. Sign-in is mandatory. Every desktop starts as an observer; **Use on
this device** transfers control through the existing relay rules.

The paired daemon owns worktrees, provider sessions, approvals, queues, files
and terminal processes. Closing a client leaves that work running. Reconnecting
loads saved history and output without replaying prompts. After an interrupted turn,
the next message automatically inspects saved progress and asks the agent to verify
what completed before acting. No manual review dialog is required; held follow-ups
remain paused until explicitly edited or removed. Editor buffers and
unsent chat drafts stay in the desktop profile; save files before changing devices.

First-time desktop setup requires one paired computer. Installed local setup can
resume automatically after its identity is verified. Switching and disconnecting
send the expected pairing ID to the main process. If the response is interrupted,
the renderer reads the operation status before enabling another attempt. Keeping
the paired computer in the chooser makes it possible to continue on that computer
as soon as it reconnects.

A desktop with an acknowledged pairing can reopen Code offline. Its previous
repositories, read-only text history and scroll position are kept in a bounded
local cache scoped to the signed-in account and paired computer. Pending sends,
attachments and live actions stay with the existing workbench and delivery logic.

Use the mobile Code vocabulary in the UI: **Repositories**, **Main**, **Worktrees**
and **New worktree**. A chat is a **conversation**. “Workspace” remains an internal
protocol/storage term, not a separate desktop concept.

Worktrees stay on the left. The center opens the conversation, with file and diff
tabs alongside it; Files, Changes and Search live in the resizable right sidebar.
The terminal stays below either central view. `Cmd/Ctrl+B` toggles worktrees,
`Cmd/Ctrl+Alt+B` toggles files, and `Cmd/Ctrl+Shift+F` opens search on the right.
Switching tabs preserves the conversation draft and editor state.

Prefix a chat message with `!` to run a noninteractive shell command, for example
`!git status`. It runs immediately in the selected checkout on the paired computer,
independently of Claude or Codex, and shows output, exit status and a Stop action
in the conversation. It requires control of that computer and permission to edit
the checkout. Commands are not queued as agent turns or added to model context.
Use the terminal for interactive programs. Recent command cards survive reconnects;
the latest 20 are shown, with up to 16,000 characters of output each. An uncertain
response never automatically replays a command. Both desktop and daemon need
this version; older computers display an update message instead of sending `!`
to the model.

Drop documents, source files or images into the composer. Documents keep their
original bytes and reach Claude or Codex through the daemon's existing file-reading
context. Up to six attachments fit in one message; each document can be up to
10 MB. Reading binary formats depends on the provider's tools. Document messages
can be queued and restored for editing; Ctrl/Cmd+Enter steering requires sending
documents with normal Enter instead. Files are never executed just by attaching them.

Pastes that exceed the 8,000-character inline prompt budget become UTF-8 text
attachments, with a four-line preview, character count and Read more control.
The complete text is retained, up to the existing 10 MB file limit. Long restored
or typed drafts also use a text attachment when sent. This uses one of the six
attachment slots and needs file support on the paired computer; use Enter to
queue it rather than steering a running turn. Long user prompts and agent
handoffs in the transcript collapse to ten visible lines with Read more.

Batch mode groups queued edits. The daemon supplies the pending follow-up count
when a turn starts, so the last queued message can validate and commit the batch.
The toggle stays on for future batches. This count is a start-of-turn snapshot,
not a live feed of messages typed or queued later.

Before changing the desktop layout, inspect the [Conductor screenshot reference](../../docs/design-references/conductor.md) and [confirmed taste guidance](../../docs/taste.md#desktop-layout-8-november-2026). The reference records the desired minimal UI; it does not replace Lucidity's branding, terminology or paired-computer behavior.

## First-run computer setup

New profiles choose whether to work on this computer or control their already
paired computer. The guided screens appear only during first-run onboarding for a new desktop
profile. Completing or skipping setup dismisses them permanently for that account
on this device; the More menu contains Settings only. The existing optional handle
offer follows setup without adding a second handle form.

On a connected local computer, **Add folder** opens the native folder picker.
Choose Git repositories or their parent folders. The background agent scans
the chosen folders and adds the repositories it finds to the list shared with
desktop and mobile. Files stay in place, and setup can continue during the scan.
The action is also available in **Open repository**. Remote clients cannot grant
local paths. Older background agents need an update for folder scanning.

Automatic background-agent installation is still unavailable in this beta flow.
A new local host needs the verified bootstrap/release feed and native installation
acceptance before this can replace the daemon's existing guided setup. The screens
do not claim that pairing or background installation has succeeded merely from
account login. Lucidity coding sessions receive scoped MCP wiring from the daemon;
independent Claude Code/Codex MCP registration remains an optional daemon setup choice.

## Development

For a private Windows x64 trial, build the desktop installer with `package:installer win32 x64 --unsigned-test` and the daemon with `npm run pack:npm` from the same clean revision. Use a clean checkout so deleted compiler outputs cannot survive into a package. The daemon pack report records the source commit/tree and whether the checkout was dirty. Then assemble on Windows:

```powershell
npm run pack:windows-test -- --installer "apps/desktop/release/<release-id>-installer-unsigned-test" --package "dist/npm" --node "C:\Tools\node-v22.17.0-win-x64" --git "C:\Tools\MinGit" --output "C:\Lucidity Windows Test"
```

Supply clean portable Node 22 and Git/MinGit distributions from their official releases. The assembler checks artifact identity and hashes, installs the locked daemon dependencies without package scripts, includes Node/Git and their notices, and verifies the kit after relocating it. npm's internal library junctions become real directories; external links, local configuration and existing output folders are refused. `Check-Installation.cmd` checks file hashes and executable startup without signing in. These hashes detect accidental changes; they are not a signing certificate or independent proof of the supplied tool distributions' authenticity.

Copy the entire output folder to a permanent location on the test PC. It contains the desktop installer and relative launchers for Codex sign-in, computer pairing and foreground agent startup. No globally installed Node/npm or published daemon is needed. The test kit does not enable automatic startup or managed updates. It includes compiled daemon code and license notices and remains private until distribution review. Claude's Git Bash requirement, actual sign-in/coding, phone continuation and reboot recovery require separate acceptance.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @lucidity/shared build
corepack pnpm --filter @lucidity/desktop check-types
corepack pnpm --filter @lucidity/desktop test
corepack pnpm --filter @lucidity/desktop build
corepack pnpm --filter @lucidity/desktop start
```

For active development, run `pnpm --filter @lucidity/desktop dev`. It starts a
loopback Vite server with React/CSS hot reload and watches main/preload code,
restarting Electron after a successful rebuild through the normal draft-saving
close flow. Close an already-running desktop instance before starting this mode.
`start` opens the last production bundle and does not watch source files.
Development retains the `lucidity-code://app` origin and its saved drafts and
preferences. Packaged builds ignore the development-server environment variable.

Set `LUCIDITY_CODE_DATA` to an isolated directory under `.context/` for testing.
`LUCIDITY_CODE_TEST_HIDE=1` hides its window. Unpackaged builds may use
`LUCIDITY_CODE_API` and `LUCIDITY_CODE_WEB` with a loopback fixture. Packaged apps
always use the production endpoints. Never test migration against a live profile
or register a second daemon against the user's production account.

After building, `corepack pnpm --filter @lucidity/desktop test:composer` checks
the rendered composer in installed Chrome (pass its executable path as the first
argument on other platforms). It uses a temporary browser profile, loopback bridge
and real workbench with delayed fixture history. It checks typing, Send availability,
focus and composer position during refresh and observer transitions at two window
sizes, including 130% zoom. Measurements go to `.context/composer-check/result.json`.
This does not exercise the installed Electron window or production connection.

`corepack pnpm --filter @lucidity/desktop test:personal` checks the Code / Tasks /
Notes switcher against the built renderer, typed account service and a temporary
Markdown vault. It covers failed captures, task editing, subtasks, comments,
search/completion, Code draft retention, note conflicts, deleted-file draft
recovery, restart and 130% zoom. Evidence is in `.context/personal-check/`.
The fixture never signs into production or changes personal tasks or notes.

Tasks uses the signed-in account's API even when the coding computer is offline.
Notes opens an existing local vault through the folder picker; choose the same
vault folder used by Lucidity. Markdown is saved explicitly with Save or Cmd/Ctrl+S.
Draft recovery stays local and is scoped to the account and vault. External edits
produce a conflict with a Save copy option. Imports never replace an existing file.
Teams is excluded from desktop. Broader parity and web retirement remain #573.

Open **Settings** from the mode switcher's More menu, the sidebar gear, or
`Cmd/Ctrl+,` in any mode. Appearance keeps the desktop's interface font (Geist or
DM Sans) and code theme on this device; editors and terminals retain Geist Mono.
Both font families are bundled locally with their licenses.

The selected conversation uses the mobile aurora colors for executing turns,
archiving, and worktree creation/setup. It follows daemon lifecycle updates,
including operations started on another device. Waiting archive receipts and
queued-only turns do not trigger it. Hidden views pause the animation, Reduced
Motion keeps static columns, and higher contrast hides the decorative layer.

Default models, Voice, Schedule and Computer use the same redacted daemon config
as iPhone. Viewing is available without taking control; edits require **Use on this
device**. Model, speech, reflection and checkout-access changes apply live.
Schedules, delivery, identity and capabilities stay in a draft until **Save &
restart Lucid**, which confirms that running coding turns will be cancelled.
Only edited fields are sent, and a fresh read rejects conflicting changes from
another device. Closing Settings preserves the underlying work and asks before
discarding a computer-settings draft. Settings refresh while open and on focus
when there are no unsaved changes.

`test:personal` also exercises shared settings with a simulated computer: observer
access, failed saves, stale edits, restart recovery, model discovery, nested
confirmation dismissal and layout at normal and 130% zoom. These checks do not
restart the user's daemon or establish native Windows or physical-iPhone parity.

The sandboxed renderer has no Node, provider credentials or direct filesystem
access. Main encrypts browser-approved credentials with OS storage. Scoped daemon
operations enforce the repository allowlist, controller ownership and file-version
checks. Closing the window flushes local drafts before exiting.

## Recovering the old desktop profile

After signing in and taking control, **Import old desktop work** reads the
older profile on the paired computer. Import is explicit and repeatable. The
original profile, dirty files, branches and worktree paths remain intact.

A recorded provider session resumes at its original working directory. Retention
is unverified until the provider accepts it; failure never silently starts a fresh
session. **Transcript continuation** explicitly starts new provider memory with
saved conversation context. Old queued prompts become notes, not executable work.
The optional draft copy keeps original drafts and newer destination edits.
Imported worktrees remain in place even when archived or removed from Lucidity.

## Local artifacts and acceptance

From a clean, committed checkout:

```sh
corepack pnpm --filter @lucidity/desktop package darwin arm64
corepack pnpm --filter @lucidity/desktop package win32 x64
node apps/desktop/scripts/smoke.mjs /absolute/path/to/app/binary .context/desktop-acceptance
corepack pnpm --filter @lucidity/desktop exec electron scripts/encryption-smoke.cjs
```

macOS packaging requires a Mac; Windows artifacts may be assembled on a Mac, but
that does not verify Windows execution. Each output under `apps/desktop/release/`
contains a build identity, Git tree/commit, Electron version and file checksums.
The Mac bundle uses a local ad-hoc signature. These artifacts are not publicly
signed/notarized installers. Packaging never publishes or replaces an installed app.
The `Desktop package acceptance` workflow checks native macOS and Windows runners.

The opt-in provider test uses a temporary Git repository and local sockets:

```sh
LUCIDITY_LIVE_DESKTOP=1 LUCIDITY_LIVE_PROVIDER=codex corepack pnpm --filter @lucidity/daemon exec tsx --test --test-force-exit src/room/desktop-live.integration.ts
```

It exercises mobile protocol → desktop protocol → mobile protocol with real
provider memory, an intervening daemon/provider restart and three executions for
three requests. It uses the signed-in provider account; it is not a physical-device
or hosted-relay test. Set the provider to `claude` to check that adapter separately.

## Release requirements

Deploy the API's desktop credential revocation and update-channel support through
the normal reviewed release process. Install the daemon with `workspace-io` support. Managed hosts also require a signed catalog entry for
the exact packaged desktop build ID; unpublished builds fail closed. No arbitrary
version, URL or update command comes from the desktop.

Before adding `macos`/`windows` client entries, upgrade existing supervisors using
a catalog they understand. Older supervisors reject these new platform values;
do not strand them by replacing their only readable feed before that upgrade.
Code signing/notarization, supported catalog publication and production deployment
remain separate release work. See [the checkpoint](../../docs/lucidity-code-handoff.md)
and Lucidity tasks #550/#557 for verified evidence and remaining acceptance.

Monaco is pinned to 0.55.1 with the existing cancellation workaround. A VS Code
extension host and full project LSP are outside this implementation.

Queued generated pastes show the original text in the normal two-line preview.
Sent generated pastes appear as their original text, folded to ten lines with
Read more. Generic attachment prompts and generated filenames are hidden for
these pastes; ordinary documents retain their file chips. The desktop can preview
new sends from its local run data. Reopened history uses the paired computer's
`pasted-text-previews` reader, fetching bounded text chunks only when needed.
This requires the updated desktop main process, daemon and relay schema; older
paired computers show an update notice for historical pastes.
