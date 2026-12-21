# Trace a Desktop Code turn

For an isolated development run, set `LUCIDITY_CODE_TURN_TRACE=1` in the Desktop main, API relay and daemon environments. Set `VITE_LUCIDITY_CODE_TURN_TRACE=1` when starting the Desktop Vite server or building its renderer. Submit a normal Code message through the composer. A test harness can turn on the same flags and use its fake provider with a scratch database.

Collect only the `code-turn-trace ` messages from the process logs and renderer console. Each JSON record contains a UUIDv7 request ID, a stage, a random process-instance label, a monotonic timestamp in milliseconds and, where applicable, an attempt number. The renderer gets its correlation ID through the existing send IPC response when tracing is enabled. The room protocol and saved messages carry no new fields. Opt-in is per process and defaults to off. The budget is 4,096 records per process instance, followed by a single limit marker. Retention follows the destination log's policy. Use isolated accounts and remove the flags after the capture.

```sh
node --experimental-strip-types scripts/summarize-code-turn-trace.mjs desktop.log renderer.log relay.log daemon.log
```

The report joins by request ID and counts distinct submitted requests with and without each stage. It also counts observations, so retries can exceed the number of requests. It reports sample count and nearest-rank p50 and p95 for intervals whose endpoints share a process-instance label. For intervals about a specific attempt, both endpoints must also share that process's attempt number. A restarted daemon starts a new clock. Desktop attempt 2 and relay attempt 2 are independent observations. They cannot be paired if a frame was lost or a process restarted.

The Desktop submit timestamp comes from the composer handler. The main-process timestamp starts at workbench submission before preflight. The renderer can emit its timestamp once send returns the actual request ID. Rejections before ID allocation and an IPC reply lost before renderer correlation leave no renderer submit row. The outbox mark follows the store write. An older daemon path can omit the outbox entirely. A transport attempt wraps the room client's send call and a socket write marks its synchronous return. Retries can first do a delivery-status query and settle without another send. Acceptance observed on Desktop uses the existing receipt, sequence or history reconciliation path.

Relay receipt covers validated automatic-control Code envelopes from Desktop device profiles. Forwarded means the relay's routing call returned success. An offline counterpart or changed computer can yield an unrouted row. Legacy direct frames and some early policy rejections leave gaps. On the daemon, receipt starts at incoming dispatch before parsing. SQLite commit marks a new successful acceptance transaction, and queue start follows the saved running transition. The daemon cannot identify the client transport from the existing request alone. The summary selects requests that have a Desktop submission record. Duplicate receipts can be replayed without another commit or queue start. The fault harness can join its cases to these rows by request ID.

The provider pipeline starts before execution enters the router. The Claude SDK and Codex app-server adapters report setup and ready boundaries around session initialization, and report inference dispatch when they hand off the prompt or call `turn/start`. The Claude CLI adapter can see its STDIN handoff and has no separate ready signal. The adapters cannot see when upstream inference starts. Dispatch to first text includes provider-side setup, network, tools and inference as applicable. First delta and its durable event are separate daemon marks. Desktop records the first nonempty streamed or replayed delta it consumes. A reply synthesized from final output or read from saved history can render without that mark. The renderer records the React commit containing revealed text and the second animation frame callback in the active visible document. That callback gives the browser a rendering opportunity. Actual presentation time and offscreen visibility remain unobserved.

Missing daemon receipt means the supplied logs contain no daemon receipt for that request. Capture may have stopped, filled its budget or omitted a process. The report cannot establish a network loss from that count, or divide end-to-end latency into one-way network times.

## Reproduce the sample

```sh
node --experimental-strip-types --test scripts/summarize-code-turn-trace.test.mjs
node --experimental-strip-types scripts/summarize-code-turn-trace.test.mjs --sample |
  node --experimental-strip-types scripts/summarize-code-turn-trace.mjs
```

The deterministic fixture uses three synthetic submissions, four transport attempts, one missing daemon receipt and one replayed duplicate receipt. SQLite transaction n=2, p50/p95 9/14 ms. Relay receipt to forward n=2, 1/3 ms. Adapter setup to ready n=1, 30/30 ms. Inference dispatch to first delta n=1, 80/80 ms. Submit to transcript frame n=1, 152/152 ms. Commit to queue start has one sample because the second queue starts in a different process instance. These values verify the summary's arithmetic and coverage rules. They are fixture timestamps. Production latency measurement and CLI comparison require their own captures.

For one measured Desktop sample with a scratch outbox and a synthetic reply, run the browser fixture on a Mac with Chrome installed.

```sh
VITE_LUCIDITY_CODE_TURN_TRACE=1 pnpm --filter @lucidity/desktop build
(cd apps/desktop && LUCIDITY_CODE_TURN_TRACE=1 node --import tsx scripts/composer-check.mjs \
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ./dist --turn-trace-sample) |
  node --experimental-strip-types scripts/summarize-code-turn-trace.mjs
```

This fixture measures the real workbench and renderer with a stubbed room client and credential encryption. Relay, daemon and provider stages are intentionally absent.
