# Daemon and Desktop gotchas

Use the [daemon development refresh workflow](../development-workflow.md#daemon-development-refresh-and-installation-retention) and the [Desktop distribution runbook](../desktop-distribution.md) for current commands.

## Connection incidents

Read the relevant incident bundle under `~/.lucidity/incidents/` and match it to the daemon's
turn log by `requestId` and sequence number. Clock skew makes timestamps unreliable for joining
events. A missing retained receipt can mean history expired. Resolve uncertainty before replaying
a request. A provider execution error means the request arrived. If the daemon completed a turn
and the phone timed out, look for the stored reply. A session reset can deliver a response
without the earlier thread context.

The [connection incident classifier](../../apps/daemon/src/room/incidents.ts) defines the current
classes. The [session hook](../../.claude/hooks/incident-digest.sh) summarizes new bundles.

## Voice diagnostics

The deliberate **Speak & Diagnose** action writes an incident under
`~/.lucidity/voice-diag/`. Compare the original text with the speakable text, then compare the
sentence chunks and synthesis results with the audio. This isolates markdown conversion,
sentence splitting, failed synthesis and clipping. The
[session hook](../../.claude/hooks/voice-diag-digest.sh) summarizes new captures.

## Relay and developer activation

### The Lucid room defaults to the hosted API (`api.lucidity.build`; `api.lucidity.my` reaches the same process and relay), independently of the build's API host.

The Mac's
daemon dials prod unconditionally, so if the phone's room socket follows the build instead,
the two land in different rooms and Lucid goes "Your computer is offline". `roomFollowsEnv`
looked like dead config and was removed once; it wasn't. Consequence to accept, not fix: on
a dev build REST points at the local API while the socket points at prod, so a
server-pushed frame (a live DM) is emitted by the local API into a relay the phone isn't
listening to. To exercise live push, make both ends agree — point `EXPO_PUBLIC_API_URL` at
prod, or explicitly set `EXPO_PUBLIC_ROOM_API_URL` in a development bundle and point an
isolated development daemon at that same relay. Release bundles ignore this override.
Do not connect acceptance fixtures to the user's active computer room.

### A daemon fix on main may still be absent from the running daemon.

Check the reported source revision and the active installed artifact before concluding a fix failed.
A running service can retain a previous build after a source update. For an approved developer
refresh, use [daemon reload](../development-workflow.md#daemon-development-refresh-and-installation-retention).
Use `--prepare-only` from an active Code turn and confirm the daemon reconnects before testing.

### A new provider-account command does nothing on the desktop until the hosted relay knows it.

Pasting a token in AI accounts closed its dialog at once, left no keychain entry and wrote nothing to `daemon.err.log`. The relay checks every command against its own copy of `@lucidity/shared`, answers "This action is not supported by the connected relay" and the request never reaches the Mac, so restarting the daemon changes nothing. Widening `ProviderAccountCommandSchema` therefore needs an API release before the feature works end to end. A field added to an existing command (such as `method` on `login`) is probably stripped silently rather than rejected, so it can start the old behaviour with no error.

### Moving the desktop's default API host signs everyone out unless the saved profile moves with it.

`DesktopAuth.load` stores the API URL inside the encrypted profile and used to throw on any mismatch, and the error the user sees is "Could not unlock your saved sign-in", which points at the keychain rather than the host. Changing the default from `api.lucidity.my` to `api.lucidity.build` in December 2026 would have done this to every 0.5.1 install. `isHostedApiUrl` now treats both names as one server and rewrites the saved profile. The same rule applies to the setup payload (`manifest.apiUrl` must equal the app's default) and the daemon's update bootstrap, which refuses a changed `feedUrl` and requires a payload's release to equal the catalog entry, archive URL included. Keep the bootstrap feed on `.my`, never rewrite URLs of versions already in the catalog, and give a new version's archives the same URL in both places.

## Provider integration and diagnostics

### Claude structured output needs the JSON Schema dialect supported by the installed SDK.

Zod 4's `z.toJSONSchema()` defaults to draft 2020-12. The pinned Claude Agent SDK rejected that dialect before the first planning call, despite TypeScript and fixture tests passing. Generate planning schemas with `{ target: 'draft-7' }` and exercise a real provider after changing schema generation. Codex also accepts this dialect. The live check and regression are recorded in `docs/daily-planning.md` and `packages/runtime/src/prompts/dayPlanning.test.ts`.

### Claude shows "Sign in needed" while `claude auth status` says logged in, and refresh changes nothing.

The daemon isn't reading the login wrongly. `requireClaudeSubscription` rejected the plan: on 2 November 2026 this Mac's account reported `subscriptionType: "Claude Ultra"`, the check only allowed Pro, Max, Team and Enterprise, and `providerFailure` reads its "subscription authentication" error as a missing login. Chat, briefings and every other Claude job failed the same way. The CLI builds that label as `Claude ${planDisplayName}` from the account, so plans can appear without an SDK release; only its `Claude API` fallback means no subscription. Print `accountInfo()` from the daemon's pinned SDK before suspecting the Keychain or launchd, because `claude auth status` reports the plan differently (`max`) and is a separate CLI from the one the SDK runs.

### Claude cannot tell a real `setup-token` from a made-up one without a request.

The SDK's `accountInfo()` and `claude auth status --json` both report a token of `sk-ant-oat01-xxxx...` as logged in, and a real token reports only `tokenSource` and `apiProvider`, with no email or plan. The first token check therefore asked for an email and told the owner that a valid token was signed out. `claudeTokenAccepted` in `providerAccounts/service.ts` makes one `claude -p --model haiku` call and reads `is_error` and `api_error_status` (401 means rejected). Tokens carry no expiry, so `claude auth status` shows `loginExpiresAt: null` for them.

### `pnpm daemon:reload` stops with a generic error, or a later `--activate` says "No prepared development refresh".

Editing a file while it packs fails the run, and it used to say only "Source changed during packaging". It now names the file and the step, ends with the first real error and a non-zero exit, and keeps the reason in `development-last-failure.json` so the later `--activate` repeats it. It also builds `shared` and the other bundled packages first; before that, a pull that changed a shared type failed type-checking in the daemon until someone ran `pnpm --filter @lucidity/shared build`. An activation cut off by its own restart leaves the daemon paused with `pending.phase: "recovery_required"` (or `activating`, `verifying`) and the app showing "Computer update in progress". The next plain `pnpm daemon:reload` finishes it, so run it again from a new session. That recovery is covered by tests against a fake service only; a real restart of the daemon has not been run through it.

### An agent tool says "Timed out waiting for the local Lucidity tool endpoint" although the message arrived: the daemon is blocking its own thread.

Local tools, the room socket and SQLite share one thread, so a slow synchronous scan stalls every tool call. In December 2026 one agent listing took 1.4s on a Mac with 102 worktree records, because a session lookup read all 817,000 saved events once per worktree, and a send built that list eight times against a 15s client limit. `daemon.err.log` shows nothing, since request times aren't logged. Poll `GET /health` on the chat port while making the call: a healthy daemon answers in a few milliseconds, so any gap is the blocking work. Fixed in #750. Keep per-worktree work out of anything a tool calls.

### Every worktree message paid a cold `--resume` because the MCP config carried the turn's request id.

Symptom: `[provider-session]` lines in `daemon.out.log` read `closed ... reason: configuration` (401 of the closures in the 9 December log, 368 of them Codex and 33 Claude, against 1,027 idle and 43 capacity), and the next message waited 1.7 to 10s for a restart instead of the 31ms a reused session takes. `sessionBindingFingerprint` hashes the whole Claude options object, `mcpServers` included (Codex hashes its thread params, whose `config.mcp_servers` is built from the same file), and `scopeCodingMcpConfig` wrote `LUCIDITY_TITLE_REQUEST_ID`, `LUCIDITY_SUMMARY_REQUEST_ID` and `LUCIDITY_MEMORY_REQUEST_ID` into the server's env, so the config path changed on every worktree and main-checkout turn and the warm session never matched. I first blamed worktree titles changing and was wrong. The env now holds only stable flags (`LUCIDITY_TITLE_TOOLS`, `LUCIDITY_SUMMARY_TOOLS`, `LUCIDITY_TURN_IDS_FILE`); `runCodeTurn` publishes the running turn's ids to that file with `publishTurnIds`, clears them in `finally`, and the MCP tools reread the file on every call. Nothing that differs from turn to turn belongs in the MCP config or any other option the fingerprint covers. `LUCIDITY_AGENT_SOURCE_ID` is still empty on agent continuation turns and set otherwise, so those turns can still close a session. After a daemon release, count `reason: configuration` closures in the log to confirm they stopped.

### The desktop dev window slows down after an hour because React keeps a performance entry for every render.

Symptom: typing and scrolling in the Vite HMR desktop app get slow after an hour or so, the renderer passes 1 GB, and `footprint` puts the growth in `app-specific tag 14` (PartitionAlloc) while the JS heap stays level, with most of it compressed or swapped. On 11 December the renderer was at 1.38 GB after 85 minutes with 59 MB still in RAM. I first suspected HMR leaking timers, then the 10-second chat pollers, and both were wrong: growth continued with no reloads. React 19.2's development build calls `performance.measure()` for each render whose props changed and never clears it, and Chromium keeps user-timing entries until they are cleared, so the window held 18,307 entries three minutes after launch. React 19.3 clears them (facebook/react#34803), so the desktop app moved to 19.3.1, while mobile stays on the 19.2.3 React Native requires. Production builds don't record them. To look inside a renderer, relaunch with `node scripts/dev.mjs --remote-debugging-port=9333` (the launcher passes extra arguments to Electron) and request a memory-infra dump over CDP (`Tracing.start` with category `disabled-by-default-memory-infra`, then `Tracing.requestMemoryDump`). It splits native memory into named allocators, and `blink_objects/.../PerformanceMeasure` growing was the clue.
