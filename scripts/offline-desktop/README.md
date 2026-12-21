# Offline Desktop read proof

LUCI-637, [GitHub #934](https://github.com/opencore-x/lucidity/issues/934). Baseline `7b9b696f`. The fixture starts with empty preview storage and throws on Node fetch and socket connect before either process loads application code. It uses disposable homes, a synthetic saved profile and enrollment, and no listeners. The subprocess pipe is the only read carrier.

## Run

Use Node 22 with SQLite support and the pinned pnpm. From a clean checkout, prepare the workspace dependencies if needed.

```sh
corepack pnpm --filter '@lucidity/desktop...' --filter '@lucidity/daemon...' install --frozen-lockfile --ignore-scripts
corepack pnpm --filter '@lucidity/desktop^...' --filter '@lucidity/daemon^...' build
corepack pnpm --filter @lucidity/desktop exec tsc -p ../../scripts/offline-desktop/tsconfig.json
bash scripts/offline-desktop/run.sh
```

## Observations

- **Baseline.** Real Desktop main loaded the synthetic cached account but attempted one room socket, one profile fetch and one device registration fetch. With all three blocked, it had no live Computer Settings or history and no saved preview. The real Settings hook lost a dirty name when the connection reported null presence. Real account routing and sidebar rendering dropped the repository border during recheck and failed refresh. The offline snapshot omitted the lock.
- **Read path.** A real Desktop RoomClient and ComputerSettingsService used fixture IPC to reach the real daemon request dispatcher, redacted config view, WorkspaceRegistry and SQLite log. History requested a single revisioned Main conversation without `open`, a workspace list, or navigation metadata. A second cold child loaded changed config and a new history revision and reply from its own fixture. SQLite's data version, opened state, revision, command IDs and stored turn stayed unchanged across reads.
- **Scope.** The fixture binds each pre-enrolled synthetic account, device, computer and opaque grant to the current protocol and a five-minute maximum lifetime on a controlled clock. It checks the binding at connect and before returning each read. Wrong identities, known revocation, expiry and incompatible protocol fail closed. History permission can be withdrawn independently. A revocation while a reply is held prevents that reply from reaching the client. Settings writes stop at the Desktop control check. The fixture also refuses reads that would open or list workspaces or escape the configured repository. A lease models locally known authority. It cannot discover cloud-side revocation during an outage.
- **Paired-device simulation.** A second Desktop RoomClient kept the same enrollment across 20 changes between two loopback address labels. The test supplies the new address locally. The old address is rejected and recovery reaches the one SQLite authority without hosted discovery or signaling. A display adapter retains the last verified identity for the real Settings hook during disconnect and the last lock label for the actual sidebar. It preserves the draft across all 20 reconnects, displays the control as read-only, and clears settings on sign-out. The preserved label is presentation only. The real routing result still blocks authorization during a failed recheck.

One arm64 Mac run with Node 22.17.0 emitted **zero additional outbound Node fetch or socket attempts** on the proposed path. All measurements use the Desktop test process's monotonic clock.

| Interval | Samples | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Cold fixture child launch to two Desktop reads | 2 | 1,852.69 | 2,184.85 |
| Cold fixture child launch to headless Settings loaded and history read | 1 | 2,472.10 | 2,472.10 |
| Same-host Settings | 100 | 0.57 | 1.28 |
| Same-host history | 100 | 1.14 | 2.35 |
| Simulated MacBook Settings | 100 | 0.50 | 0.79 |
| Simulated MacBook history | 100 | 1.04 | 1.44 |
| Synthetic address-change trigger to revisioned history | 20 | 17.15 | 18.37 |

The cold interval includes TSX, child startup and synthetic seeding. Read intervals include fixture IPC, daemon handling, SQLite for history and response parsing. The headless hook verifies usable settings state. Electron, physical paint and physical transports are outside those intervals.

## Decision

**Go for further read-only prototyping. No-go for production routing or writes.** The daemon entrypoint, Desktop transport integration, keychain operations, endpoint discovery and signed compatibility records remain separate work. The fixture substitutes plaintext test storage, a local grant and policy toggles for real peer authentication and revocation. It uses no provider and does not demonstrate agent identity refresh, handoffs, provider discovery, updates, Terminal, approvals or mobile readiness. Physical MacBook LAN reconnect, Wi-Fi isolation and failover to the hosted relay still need verification. A production path needs a reviewed authentication and compatibility scheme, an explicit offline expiry policy, stale-state presentation and the actual Desktop lifecycle wired to those checks.
