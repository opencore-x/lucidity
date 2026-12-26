# Offline Desktop read proof

LUCI-637, [GitHub #934](https://github.com/opencore-x/lucidity/issues/934). Baseline `7b9b696f`. The fixture starts with empty preview storage and throws on Node fetch and socket connect before either process loads application code. It uses disposable homes, a synthetic saved profile and enrollment, and no listeners. The subprocess pipe is the only read carrier.

The baseline runs in its own test process and drains startup and the held profile request during teardown. Its one-second cached sign-in check seeds a local device profile so the timing is independent of first-run hardware discovery. The offline read case starts with its own empty blocked-network counter and requires it to stay empty.

## Run

Use Node 22 with SQLite support and the pinned pnpm. From a clean checkout, prepare the workspace dependencies if needed.

```sh
corepack pnpm --filter '@lucidity/desktop...' --filter '@lucidity/daemon...' install --frozen-lockfile --ignore-scripts
corepack pnpm --filter '@lucidity/desktop^...' --filter '@lucidity/daemon^...' build
corepack pnpm --filter @lucidity/desktop exec tsc -p ../../scripts/offline-desktop/tsconfig.json
bash scripts/offline-desktop/run.sh
```

`run.sh` runs the test files one at a time. Several of them cold-start a fixture daemon, and run side by side on a throttled MacBook they slowed each other past the 40 s limit. The limit is unchanged and still applies to each file.

## Observations

- **Baseline observations.** Real Desktop main loaded the synthetic cached account but attempted one room socket, one profile fetch and one device registration fetch. With all three blocked, it had no live Computer Settings or history and no saved preview. The baseline display probe reports whether the dirty name survives a real null-presence transition, whether the repository border shows during reconnect and failed refresh, and whether the offline snapshot includes the lock. At the baseline revision all four were absent. These are observations, so the probe also passes if those behaviors improve.
- **Read path.** A real Desktop RoomClient and ComputerSettingsService use fixture IPC to reach `ScopedComputerReads`, the daemon's redacted config view, WorkspaceRegistry and SQLite log. The read service recognizes only Settings and a single revisioned conversation. It validates the lease before the read and again before releasing the response. History excludes `open`, workspace lists, navigation and pagination. A second cold child loads changed config and a new history revision and reply on an empty preview cache. SQLite's data version, opened state, revision, command IDs and stored turn stay unchanged across reads.
- **Scope.** The fixture binds each pre-enrolled synthetic account, device, computer and opaque grant to the current protocol and a bounded lifetime on a controlled clock (five minutes for paired LAN, `SAME_HOST_OFFLINE_READ_MS`, 24 hours, for the same Mac). It checks the binding at connect and before returning each read. Wrong identities, known revocation, expiry and incompatible protocol fail closed. History permission can be withdrawn independently. A revocation while a reply is held prevents that reply from reaching the client. Settings writes stop at the Desktop control check. The fixture also refuses reads that would open or list workspaces or escape the configured repository. A lease models locally known authority. It cannot discover cloud-side revocation during an outage.
- **Paired-device simulation.** A second Desktop RoomClient kept the same enrollment across 20 changes between two loopback address labels. The test supplies the new address locally. The old address is rejected and recovery reaches the one SQLite authority without hosted discovery or signaling. The fixture display adapter consumes the actual connection events, including null presence, and keeps the dirty draft for the same verified pairing while marking it disconnected. It uses `AccountRoutes` reconnect mode on the same pairing and reset for a new identity. It renders the retained lock as `Personal (checking)` during every recheck, while authorization remains unready. A different repository or revision gets no retained label. Synthetic account and sign-out lifecycle changes and a changed-computer presence event clear both draft and label. Delayed prior-owner policy replies leave them cleared. This adapter is fixture policy. Production does not use it.

The event-driven rerun on an arm64 Mac with Node 22.17.0 observed 40 null-presence events over 20 reconnects and emitted **zero additional outbound Node fetch or socket attempts** on the proposed path. All measurements use the Desktop test process's monotonic clock.

| Interval | Samples | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Cold fixture child launch to two Desktop reads | 2 | 1,884.64 | 2,505.59 |
| Cold fixture child launch to headless Settings loaded and history read | 1 | 2,836.53 | 2,836.53 |
| Same-host Settings | 100 | 0.66 | 1.48 |
| Same-host history | 100 | 1.31 | 3.14 |
| Simulated MacBook Settings | 100 | 0.63 | 0.83 |
| Simulated MacBook history | 100 | 1.29 | 1.63 |
| Synthetic address-change trigger to revisioned history | 20 | 25.12 | 28.10 |

The cold interval includes TSX, child startup and synthetic seeding. Read intervals include fixture IPC, daemon handling, SQLite for history and response parsing. The headless hook verifies usable settings state. Electron, physical paint and physical transports are outside those intervals.

## Decision

**Go for the scoped read boundary. Production local and LAN routing remain gated.** The fixture supplies synthetic peer authentication, lease issuance, compatibility and revocation. The production read service consumes those decisions from a trusted transport and caps leases at five minutes unless the same-Mac reader raises the limit. The relay forwards request payloads to the daemon without a verified caller-device field. The existing loopback token proves access to the host account, and attachment sessions prove the Lucidity account. Neither provides a verified device-bound offline read lease. Managed compatibility currently depends on the update control connection.

Before enabling host reads, bind issuance to the authenticated Desktop device and current account and daemon pairing. Store the bounded lease and its compatibility evidence through the platform credential store. Define how the daemon verifies expiry and invalidates leases on pairing replacement, known revocation or incompatible updates, including after a cold restart. Connect the read route to Desktop main with a typed distinction between an unavailable transport and an explicit denial. Only transport unavailability may choose the relay. Keep write, Terminal and approval paths on their existing control checks.

Paired LAN reads also need a mutually authenticated transport using established device identity and a local address discovery mechanism. Cached addresses only locate the peer. Verify physical MacBook reconnects, Wi-Fi isolation, hosted fallback and the installed Desktop lifecycle before activation. The fixture keeps a controlled clock and one daemon authority, with no provider or hosted calls.

## Same-host grant and UNIX socket (LUCI-641)

The macOS-only case in `hostRead.test.ts` starts a private UNIX socket in each
daemon fixture process. Desktop main uses `HostReadClient.read(request, signal)`
and the Settings service over that socket. Only the enrolled bearer reaches
`ScopedComputerReads`, with the same redacted config and SQLite history functions
as the pipe fixture. The Node network block allows only the exact socket path
published by the fixture. It still rejects every TCP connect and fetch. Cold
samples include the child and TypeScript loader startup. Each timed warm pair
includes protected discovery, grant verification and both reads.

The fixture injects authenticated device and host identities, compatibility
state, and Desktop credential encryption. Desktop enrollment submits a fresh
bearer digest to the relay's HTTPS control handler. The test lets the daemon
poll through its control client during Desktop's readiness wait. A 202
alone saves no credential. The fixture covers a just-missed poll, a daemon
denial that ends the attempt, and cancellation after an account replacement. The
fixture nominates the sole socket allowed by its network guard. Actual Desktop
discovery reads the daemon's owner-private locator
and verifies its directory, file and socket before sending the bearer. The daemon
authenticates the bearer and returns its bound peer and expiry before the shared
`CodeReadRoutes` supervisor accepts the session. The daemon stores the bearer
digest and bounded scope in an owner-private, synced record. A new process loads it against current
authority. The test sees new config and history data under the same revision,
withholds an in-flight reply after scope changes, and verifies revocation after
another restart. The Desktop holder uses the existing credential encryption
interface and binds the saved grant to the exact Desktop sign-in and build. It
checks its lifecycle before sending and before returning a reply.
Only a missing endpoint or refused connection can select the relay. An explicit
denial, expired grant, stale scope, invalid response or aborted read stops there.

Production bootstrap and routing stay gated. To activate this path:

1. The dedicated HTTPS control endpoint is disabled by default. It uses the
   authenticated Desktop credential, its active registered installation proof,
   the canonical managed computer credential and local installation proof, and
   the ready verdict for the exact Desktop release and host protocol. Desktop
   submits after device registration and a managed compatibility verdict,
   then stores the verified peer and expiry through Electron safe storage.
2. Schedule the daemon control poll when installed routing is enabled. The
   daemon only accepts evidence from separately authenticated HTTPS, compares
   its current host credential, computer ID, version and protocol, and stores
   the grant until `SAME_HOST_OFFLINE_READ_MS` (24 hours) after the offer was
   issued. The offer itself stays fresh for five minutes, and Desktop renews
   about every four while online, so the 24 hours starts from about when the
   connection was lost. Explicit control denial removes the grant, as does an
   empty reply while the accepted offer should still be held. An empty reply
   after that changes nothing, so quitting Desktop does not end access.
   The daemon drops a stored binding when a changed local installation is
   observed. A relay restart clears pending offers. During a hosted outage,
   revocations the host has yet to learn may take effect only at expiry, which
   means a removal made on another device can take up to 24 hours to reach an
   offline Mac.
3. Start the private endpoint from installed daemon startup after establishing
   directory ownership. Desktop allows 20 seconds after offer acceptance for
   the daemon's normal 15-second poll, 3-second response budget and 2 seconds
   of margin. Its verification window is capped at 30 seconds after acceptance.
   Only unavailable transport is retried. The current socket protocol uses
   403 for both a pending bearer and an explicit denial, so a late or missed
   daemon poll can still prevent enrollment. Verify this timing on installed
   startup before opening the gate. The same-OS-account boundary assumes other
   processes running with that account are trusted.
4. Exercise normal installed cold startup, the real keychain, Settings and
   loaded Main and worker history, and update, repair and rollback before
   enabling it. A Desktop with nothing saved can discover the conversation its
   grant covers and read it at the discovered revision (below), but the
   workbench still loads offline history only for a workspace and revision it
   already knows. Existing hosted startup remains in place.
   The existing pipe simulation covers paired address changes. Physical LAN and
   discovery need a different transport and remain outstanding.

## Desktop startup with a saved grant

`hostReadStartup.test.ts` runs that path through a real `DesktopConnection` with `hostReadDirectory` set, which is what Desktop main passes when `LUCIDITY_DESKTOP_HOST_READS=1` on macOS. The profile is a synthetic, previously paired Desktop: a saved sign-in, the device identity and the daemon's local endpoint files, with no preview cache. The daemon fixture starts its grant clock at the real time (`wallClock` in the seed), so Desktop checks expiry against `Date.now()` as installed use does.

A Desktop that starts before its grant exists gets `unavailable` locally, and Settings reports the computer offline. Once the daemon has polled the relay control handler and Desktop has verified and saved the grant, the same running Desktop reads Settings and history without restarting. After both processes restart against changed daemon data, a new Desktop reads the new machine name and saved reply. Repeated reconnect attempts keep the grant, and cancelling a held history read denies only that read. A locked credential store, a different saved sign-in, an older Desktop release, an expired grant and a revocation (also after another daemon restart) are each refused. Sign-out clears the grant even though its hosted revocation request is refused. None of these reach the relay adapter.

`hostReadRenewal.test.ts` runs renewal against the same fixture daemon on a shared clock, with a real scoped history read after every 250 ms install check: a late and an early daemon poll, sign-out after the daemon installed the new grant, and a revocation during renewal. It used to be the second test in `hostReadStartup.test.ts`. On a MacBook throttled to 20% CPU speed the cold-restart test took about 26.5 s and the renewal test about 25.5 s, so together they ran past the 40 s file limit every time. Most of the renewal time is the 73 reads with a valid grant during the late poll (about 15 s) and the daemon start (about 5.4 s). Each file now has the full limit.

The network guard refuses every hosted request the Desktop attempts (room and update sockets, profile and device refresh, and the sign-out cancellation), and the test reports their counts. The reads don't depend on any of them. Enrollment still uses the fixture's injected device and host identities and a synthetic ready view. The online path where `DesktopConnection` registers the device and reaches a managed compatibility verdict through the hosted room isn't exercised here.

## Discovery from an empty cache

`discovery.test.ts` persists a grant for Main at revision 1 through the real
enrollment, then starts three daemon generations. Each generation gets a new
`SupervisedHostReads` and `CodeReadRoutes` with no saved repository, Worker or
revision. `selectOfflineConversation` asks the daemon over the private socket
which conversations the grant covers (`discoverWorkspaces`), then reads that
history at the discovered revision. Generations 1 and 2 return each
generation's own saved reply. In generation 3 the Main conversation has been
cleared to revision 2: discovery lists the new revision and the old one is
refused. Cancellation, a replaced sign-in,
another device, expiry and revocation are refused, and no read reaches the
relay adapter, writes to the daemon's SQLite store or makes a hosted request.

The same-Mac grant names no conversation. Discovery lists every non-archived
worktree, plus Main for each repository where the daemon allows in-place work,
20 to a page: repository ID, the Worker ID for a Worker, a label (`Main` or the
Worker's title) and the current revision. Each history read looks the
conversation and revision up again, so archived, removed, unknown and stale
ones are refused. It reads through the daemon's existing history source, so
nothing opens a workspace. The relay is never asked for discovery. A paired LAN
grant still names one conversation revision and lasts five minutes.

With nothing listed and no computer connection, the Desktop workbench opens
what discovery returns, read-only, with a notice saying so
(`apps/desktop/src/offlineWorkbench.test.ts`). It shows the newest ten turns of
each conversation. The phone doesn't call discovery yet.

A second test selects through a real `DesktopConnection` with `hostReadDirectory`
set and no saved workspace, then signs out while the history read is held; that
selection is refused. `DesktopConnection` keeps the enrollment lifecycle,
sign-in, account and device it started with for the whole selection, so a
change between discovery pages or before history ends it rather than
continuing under another grant (`apps/desktop/src/offlineDiscovery.test.ts`).

While the API cannot judge the host (usually the daemon's relay socket has not come back after a drop) it answers 503, not 403, and keeps the offer. It does the same for an unknown offer in the 5 minutes after it restarts. Desktop retries an offer the daemon never claimed and adopts a late claim over the local socket. `hostReadDrops.test.ts` replays 48 drops by default; `LUCIDITY_REPLAY_DROPS=168` replays a working day.

## Same-Mac sends while the relay is away (LUCI-643)

`hostWrite.test.ts` runs a plain text worktree message from the real Desktop workbench and outbox to the real daemon gate, queue, SQLite and private UNIX socket, with the relay's controller arbiter and write-control route in process, an in-memory relay and a fake provider. It is macOS only. Every switch is off outside the fixture: `LUCIDITY_HOST_WRITE_CONTROL` (API), `LUCIDITY_RELAY_CODE_CONTROLLER` and `LUCIDITY_DAEMON_HOST_WRITES` (daemon), `LUCIDITY_DESKTOP_HOST_WRITES` (Desktop).

The grant lasts 15 minutes (`SAME_HOST_OFFLINE_WRITE_MS`) and Desktop renews it every 5 while it holds control, so losing the relay leaves at least 10 minutes. The daemon keeps it in memory only. While the daemon has a relay socket the local endpoint admits nothing, so there is one writer at a time. While the relay is away, the device the relay named last still holds control.

A message accepted this way is durable on the computer, but its reply reaches Desktop only when the relay returns. With the whole internet down the provider cannot be reached either. Claude (Agent SDK 0.3.357, API pointed at a closed port) retried 10 times over about 193 seconds and then failed the turn. Codex 0.177.4 printed `Reconnecting... waiting for network` and was still waiting after 20 minutes. Lucidity retries neither.
