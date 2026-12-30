# Local development gotchas

These notes describe disposable development sessions. CI, release builds and distribution run on standard GitHub-hosted runners.

## Worktrees and configuration

### The REST API host is build-time only.

There is no runtime environment picker any more
(no Development/Production toggle, no editable dev URL, no Developer Mode). `.env` decides.

### An API watcher can respawn on the same port.

A successful health request can come from the wrong checkout. Identify the listener and its
working directory with `lsof -p <pid> | awk '$4=="cwd"'`. If it is your watcher, stop that
specific parent and confirm the port stays free. Otherwise use an isolated port. Verify a route
or response unique to the intended checkout.

A relaunched development client can still run an earlier bundle with the old API host.
Inspect the running app's network logs rather than relying on the currently served bundle.
A connection refusal indicates the target listener is absent. Compare it with the actual
configured host and port before changing privacy permissions.

### `Constants.expoConfig` on an Android debug build comes from the APK, NOT from Metro — so it drifts from the JS running beside it.

Symptom: every screen sits on a spinner, the accessibility
tree is empty, and it reads as slow queries or a broken render, while `curl` against the API
answers instantly. The app was dialling `a LAN hostname on port 3001` (mDNS, which the emulator cannot
resolve) an hour after `.env.local` had repointed it at `localhost:3001`. There is no
expo-dev-launcher in this build, so there is no manifest to read at runtime: `expo-constants`
falls back to the `app.config` asset baked in at NATIVE build time, and only another
`expo run:android` replaces it. `EXPO_PUBLIC_*` is the opposite — babel inlines it into the bundle
on every Metro serve. So the two halves of the same config disagree, and the JS half is the one
that is right. Check them against each other rather than trusting either: the manifest is
`curl -s -H 'expo-platform: android' http://localhost:8081/ | grep -o '"apiUrl":"[^"]*"'`, the
bundle is a `grep` for the host in `launchAsset.url` fetched from that manifest. `stores/envStore.ts`
now prefers `process.env.EXPO_PUBLIC_API_URL` and keeps `extra.apiUrl` as the fallback; in a
release build one build bakes both, so they agree there.

### A second workspace's Metro on :8081 will serve your simulator its bundle, not yours.

Same trap
as the API on :3001, one layer down: `expo run:ios` in another worktree owns :8081, your
`expo start --port 8082` sits idle, and the app keeps loading the *other* checkout's JS — so your
edits appear to do nothing and every screenshot is of someone else's build. Symptom to watch for:
your Metro log shows no bundle requests at all while the app is plainly running. The dev-client
deep link (`lucidity://expo-development-client/?url=…`) does **not** override it on a build without
expo-dev-launcher. What does work is the RN launch argument:
`xcrun simctl launch <udid> com.lucidity.app.dev -RCT_jsLocation 127.0.0.1:8082`. Confirm by watching
your own Metro log for the bundle before trusting a single screenshot. Note `expo run:ios` itself
re-points you at :8081 the moment it finishes — it auto-opens
`com.lucidity.app.dev://expo-development-client/?url=http%3A%2F%2F<lan-ip>%3A8081` regardless of what
you're running, so after every build you have to terminate and relaunch with `-RCT_jsLocation`. And
you can't head that off with `expo run:ios --port 8082`: `--port` and `--no-bundler` are mutually
exclusive, and `--no-bundler` is what you want anyway when Metro is already up. And
`-RCT_jsLocation` lasts ONE launch, on a phone as much as a simulator
(`xcrun devicectl device process launch … com.lucidity.app.dev -- -RCT_jsLocation <ip>:8082`): the
moment someone kills the app and opens it from the home screen it loads from :8081 again, which
on 2026-09-25 was another checkout's Metro, so "your changes are gone" came back three times.
For an isolated development session, verify the explicit Metro port before each capture. Related: a fresh checkout
needs `pnpm --filter @lucidity/shared --filter @lucidity/db build` before Metro can resolve
`@lucidity/shared` — `pnpm install` alone leaves `dist/` missing and the bundle fails.

### A device can load the wrong Metro bundle.

Check the Metro host and port shown in the development app and its bundle requests before
using screenshots as evidence. A launch override lasts one launch. Preserve the owner's
existing development session and use an isolated Metro port for an authorized test.

### A saved Metro address can go stale after DHCP changes.

A locally reachable hostname can remain stable across address changes. Confirm the configured
host and the listener's `/status` before changing the app or launching it on a personal device.

### Fast Refresh goes silent when the file has a syntax error, and the app keeps showing the last good bundle.

So a screenshot taken after a broken edit is a screenshot of the code *before* it —
identical-looking screenshots across three different edits is the tell, not a sign the edits didn't
matter. Metro logs the `SyntaxError` and otherwise says nothing on screen. `grep -c SyntaxError`
your Metro log before comparing any two shots, and prefer a full relaunch over trusting a refresh.

### A shell `EXPO_PUBLIC_*` override does NOT beat the root `.env` under `expo start`.

`EXPO_PUBLIC_API_URL=http://host:3099 pnpm dev:mobile` looks like it works — Metro starts,
the bundle builds, the app runs — and the bundle still contains whatever `.env` says. Symptom
is a screen that renders perfectly with no data and no error, because the app is talking to an
API host that isn't listening; it reads as "the query returned nothing". Expo logs
`injecting env (8) from ../../.env` and that wins. To check rather than assume, grep the served
bundle: `curl -s 'http://localhost:8081/<entry>.bundle?platform=ios&dev=true' | grep -o 'host:30[0-9][0-9]'`.
The fix is to run the API on the port `.env` already names, which also means the port-3001
warning above applies — verify a route you just added answers before trusting any result.

### Port 3001 may belong to another workspace.

A stale API from a different checkout answers
200 and 404s your new routes, so you silently test the wrong build. Run yours on another
port and confirm a new route responds before trusting any result.

### A Lucidity worktree has ten ports of its own; use them instead of 3001 and 8081.

The daemon
gives every worktree a block and exports its first port as `LUCIDITY_PORT` to the agent's shell,
the setup command and the archive command (4100, 4110, and so on; the Code screen's main session
has none and keeps the defaults). `pnpm dev:api` reads it already, so in a worktree the API comes
up on `$LUCIDITY_PORT` with nothing passed. Metro does not: start it with
`expo start --port $((LUCIDITY_PORT + 1))`, and remember the bundle's API host still comes from the
worktree's `.env` (see the `EXPO_PUBLIC_*` gotcha above), so set `EXPO_PUBLIC_API_URL` there to the
same port.

### Shared design references and personal scratch use different paths.

Check the root `.gitignore` allowlists before saving artifacts. The repository tracks
shared design references, selected skills, settings and hooks. Use the
[design reference index](../design-references/README.md) for approved references and the
task record for handoffs.

### An ignored handoff can disappear when its worktree is archived.

Record task-owned context on the Lucidity task. Put shared, durable instructions in the
repository and keep private logs, scratch files and credentials out of handoffs and Git.
Record the branch, exact checks, known gaps and next step before archiving.

### Turbo's cache is ALREADY shared across every worktree, and it is the ABSENCE of `cacheDir` that does it.

Turborepo detects a linked worktree and redirects the cache to the *main*
worktree's `.turbo/cache`, so a task built in one worktree is a cache hit in the
next — a fresh worktree's `pnpm check-types` can come back `FULL TURBO` in ~280ms having built
nothing. Setting an explicit `cacheDir` in `turbo.json` **disables** that and gives every
worktree its own cache, so the obvious-looking "let's configure where the cache lives"
optimisation silently makes every new worktree slower and nothing reports it. The tell that
sharing is live: the replayed logs name a *different* workspace than the one you're standing in
(`@lucidity/notes:build: ... /lucidity/skopje/packages/notes`). It only holds while the hashes
match — `build` declares `inputs: ["$TURBO_DEFAULT$", ".env*"]`, so a root `.env` that differs
between worktrees busts every entry, and `.env` is gitignored so nothing keeps them in step for
you. Related: a fresh worktree still needs `pnpm install` (~14s, the pnpm store is global and
hardlinked) before any of this is reachable.

## Development checks

### Lint catches a class of bug `tsc` cannot.

The React Compiler rejects a `useCallback`/
`useMemo` whose dependency is an optional member expression (`person?.handle`) that the body
then dereferences (`person.handle`) — reported as `Compilation Skipped: Existing memoization
could not be preserved`, an *error*. Hoist to a plain binding first. `pnpm check-types` is
clean through all of these, so run `pnpm lint` before committing mobile work.
