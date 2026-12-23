# Scoped Code output

LUCI-643 receive path. These are disabled-by-default composition points. The installed Desktop `watchTurn`, mobile `pull` and daemon relay handlers still use their existing route.

Call `scopedCodeOutput` with the daemon's existing `RuntimeStore`. Wire it only on an authenticated, receive-only transport channel. Each request needs an independently verified `code-output` session for its exact account, device, computer, session generation, repository, workspace, revision and accepted request ID. A command payload, write grant or control token cannot supply that session. The issuer must bind the grant to the daemon installation that admitted the turn and invalidate the signal on revocation or replacement. The revision callback resolves the scope against the current paired installation and authorized workspace. Main needs the revision stamped on the admitted request. Registered worktrees use revision `0`. This endpoint cannot establish admission for an older, unpinned Main turn.

Use `watchDesktopCodeOutput` at Desktop's watch boundary and `pullMobileCodeOutput` at mobile's recovery boundary once the caller has that verified session and a contiguous saved cursor. Feed the returned frames into the existing consumer for that turn. Give one receiver sole ownership of the turn's output. An opt-in consumer must avoid also watching the same request through the legacy relay. Once a receiver is selected, the legacy pull cannot be used as its fallback. Any alternate same-host, LAN or relay adapter must verify the same scope and generation and bound incoming payloads before parsing. Signal a known transport disconnect separately from a permission denial. Cancel the authorization signal on sign-out, replacement or expiry. Reuse the receiver and call `resume()` when a route returns. On a new verified generation, create a receiver from the last acknowledged cursor.

The daemon reads at most 16 SQLite records per page and caps each record at 64 KiB. A quiet page waits up to one second for a committed event, with at most 64 waiting requests per handler. A receiver requests one page at a time and advances only after a consumer acknowledges delivery. A consumer that applies output asynchronously should commit it by sequence and honor the supplied cancellation signal. Control and approval frames occupy a cursor position without exposing their contents. A missing or oversized durable record requests authorized history recovery. The receiver never skips a missing record, resubmits the prompt, sends a privileged command or falls back after denial. A caught-up terminal receipt closes the receiver without emitting a second final.

The fixture simulates three authenticated routes in one process with JSON copies at each boundary and one disposable SQLite authority. Actual local IPC, paired TLS and hosted stream enrollment still need to supply receive-only grants and adapters. No network discovery, inference, or installed rollout is exercised here.

## Verify

From `apps/daemon` with Node 22 and compiled workspace dependencies or their TypeScript source mapping:

```sh
node --import tsx --test src/scopedCodeOutput.test.ts ../../scripts/code-output/scopedOutput.test.ts
```

The tests race late local and LAN pages against a relay switch on eight interleaved accepted worktrees. They verify one final per receiver, SQLite reopen, denied scopes, cursor gaps, cancellation and backpressure. The timing samples start at a receiver watching saved output and at the simulated local disconnect. They exclude provider first-token time and real network latency.
