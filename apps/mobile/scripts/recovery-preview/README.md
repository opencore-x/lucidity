# Interrupted work acceptance fixture

Run from the repository root:

```sh
pnpm --filter @lucidity/daemon... build
node apps/mobile/scripts/recovery-preview/server.mjs
```

In a second terminal, from `apps/mobile`:

```sh
node scripts/recovery-preview/start.cjs
```

Launch a compatible iOS debug client on a dedicated simulator with
`-RCT_jsLocation localhost:8116`. The isolated WebSocket backend listens on 8117.
The fixture uses the production review screen, hook, room client, draft storage,
workspace commands, queue and SQLite ledger. Inference and the containing conversation navigation are replaced. The preview menu
also opens the production automation run screen with a synthetic saved workflow;
its automation actions are disabled. It never connects to a real computer room,
provider, GitHub or another external action service.

State lives under `.context/recovery-preview/`: a real Git checkout, an interrupted
request, a synthetic publication marker, and a dependent queued message. Inspect
`http://127.0.0.1:8117/state` for the authoritative review and conversation. Restarting
the server reopens the same database; remove only this fixture's state to start over.

The preview menu contains appearance and connection controls, outside the production
screens. Open **Interrupted work** or **Saved workflow progress** from there.

Check read-only Git evidence (including `manual.txt`), expired approval text, the
diff disclosure, light/dark appearance, a draft across Disconnect/Reconnect and cold
app launch, and two rapid Send continuation taps. The new instruction should appear
once in server history. The original terminal must stay `interrupted_unknown` and
`Announce the release` must stay held. Kill and restart the backend and cold-launch
the app again: the accepted decision and continuation ID must be unchanged.

Save screenshots and accessibility trees under `.context/`. Always pass the Metro
launch argument again after terminating the app. Stop only this fixture's servers
and simulator when finished. Android uses the same backend: reverse ports 8116
and 8117 on a disposable emulator, set `debug_http_host` to `localhost:8116` in
`com.lucidity.app_preferences.xml`, then relaunch its compatible debug client.
`ReactNativeDevPrefs.xml` does not store the host preference.

The fixture serves its DM Sans assets at `/__preview/font/WEIGHT`, because Android
normalizes the parent segments in Metro’s pnpm asset URLs. Font loading failures
are shown in the preview instead of leaving a blank screen.
