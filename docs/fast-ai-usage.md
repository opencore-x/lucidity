# AI usage

Fast AI is Jev, hosted by Lucidity. Every current account and new signup receives a complimentary personal feature grant during beta. There is no invite list. The migration preserves operator-managed grants; organization grants retain their existing membership, privacy and operation limits. AI consent remains separate and is required before task text is sent.

The Fast AI allowance is **$5 per account per UTC week**, resetting Monday at 00:00 UTC. Clients receive percentages and reset times only. Commands, their retries, and Smart Capture use the same durable ledger. The retired hosted day-plan route remains unavailable in production; its injectable test path also uses the meter.

Before each provider attempt, `reserve_fast_ai` serializes admission with the existing daily service fuse and reserves $0.01. The fixed Jev model and 128 KB request guard bound input at the [published $0.04 per million input tokens](https://vercel.com/ai-gateway/models/jev), with headroom. Successful responses settle to the Gateway's reported cost, rounded up to a micro-dollar. Missing cost, timeout, cancellation after transmission, process death, and unknown errors retain the hold. Explicit authentication, billing, rate-limit and invalid-request rejections release it. Daily attempts still count after refunds. A cost above the reservation pauses admission for a day so the pricing assumption can be inspected.

An account needs a full reservation remaining to start another call. Task deletion does not refund usage. Settling the same attempt twice is a no-op. Ledger rows contain amounts, timestamps and origin, never task text. Previous weeks remain retained but no longer count toward admission. There is no client-writable allowance endpoint.

`GET /api/smart-capture/usage` returns the caller's Fast AI snapshot. Connected Claude and Codex snapshots travel through the authenticated computer room and read subscription limits without starting inference. Codex uses `account/rateLimits/read`. The pinned Claude SDK's usage control is experimental; missing or failed readings must remain unavailable, never inferred from conversation token counts or displayed as zero.

## Release order

1. Review and apply migration `0067_fast_ai_weekly_usage` using the normal Drizzle migration workflow against the intended database. It backfills grants but does not enqueue old tasks.
2. Deploy the API, then update the daemon and mobile clients. Old daemons do not advertise the `usage` capability; the mobile UI must handle that explicitly.
3. Verify a consenting beta account can use Fast AI and read its own usage, and that connected subscriptions return readings. This checkout's tests do not deploy or change production data.

Local verification uses an isolated PostgreSQL instance and the real migrations. The integration suite covers simultaneous requests near the weekly cap, daily admission, retries, unknown billing, idempotent settlement, account isolation, new signup grants, consent, reset boundaries and capture/task deletion.
