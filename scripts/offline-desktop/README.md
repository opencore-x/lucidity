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

## Observations

- **Baseline observations.** Real Desktop main loaded the synthetic cached account but attempted one room socket, one profile fetch and one device registration fetch. With all three blocked, it had no live Computer Settings or history and no saved preview. The baseline display probe reports whether the dirty name survives a real null-presence transition, whether the repository border shows during reconnect and failed refresh, and whether the offline snapshot includes the lock. At the baseline revision all four were absent. These are observations, so the probe also passes if those behaviors improve.
- **Read path.** A real Desktop RoomClient and ComputerSettingsService used fixture IPC to reach the real daemon request dispatcher, redacted config view, WorkspaceRegistry and SQLite log. History requested a single revisioned Main conversation without `open`, a workspace list, or navigation metadata. A second cold child loaded changed config and a new history revision and reply from its own fixture. SQLite's data version, opened state, revision, command IDs and stored turn stayed unchanged across reads.
- **Scope.** The fixture binds each pre-enrolled synthetic account, device, computer and opaque grant to the current protocol and a five-minute maximum lifetime on a controlled clock. It checks the binding at connect and before returning each read. Wrong identities, known revocation, expiry and incompatible protocol fail closed. History permission can be withdrawn independently. A revocation while a reply is held prevents that reply from reaching the client. Settings writes stop at the Desktop control check. The fixture also refuses reads that would open or list workspaces or escape the configured repository. A lease models locally known authority. It cannot discover cloud-side revocation during an outage.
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

**Go for further read-only prototyping. No-go for production routing or writes.** The daemon entrypoint, Desktop transport integration, keychain operations, endpoint discovery and signed compatibility records remain separate work. The fixture substitutes plaintext test storage, a local grant and policy toggles for real peer authentication and revocation. It uses no provider and does not demonstrate agent identity refresh, handoffs, provider discovery, updates, Terminal, approvals or mobile readiness. Physical MacBook LAN reconnect, Wi-Fi isolation and failover to the hosted relay still need verification. A production path needs a reviewed authentication and compatibility scheme, an explicit offline expiry policy, stale-state presentation and the actual Desktop lifecycle wired to those checks.
