# Jev task capture

Decision recorded on 24 September 2026: production Jev requests run in the
**Lucidity backend**, using a server-held Vercel AI Gateway key. Phones, watch
clients, shortcuts and MCP create tasks through Lucidity; they never receive the
provider key. The daemon's Keychain-backed CLI remains a development evaluation
tool. Claude/Codex continue to handle reasoning, writing and complex operations.

Tracking: Lucidity **#457** (M2, intentionally open for ideas and decisions) and
**#458** (M11, Free/Pro access and quotas). This implementation is the first capture
slice, not the complete task-command router, billing product or movie card.

## Implemented behavior

1. Save the task immediately through the existing API. A database trigger creates
   one durable analysis job for an eligible new root task in the same transaction.
   This covers both regular creation and the native quick-capture receipt/insert.
   Retried operations do not create extra tasks or analysis jobs.
2. A background API worker reserves quota, rechecks access and calls Jev once with
   bundled intent, project, date and duplicate questions. Task creation does not
   wait for this request. No automatic reasoning-model fallback runs on failure.
3. The task details in iOS, Android and web show suggested project/date fields and
   possible duplicates. The creator can **Apply**, **Dismiss**, open the duplicate,
   or **Undo** an application. Applying never deletes or merges another task.
4. A database revision protects intervening edits. Apply and undo lock the task
   and job atomically. An edited task, newly added subtask, or unavailable project
   cannot receive an obsolete suggestion. Explicitly supplied project/date fields
   are preserved. No automatic title rewriting, reminder or priority change occurs.

Eligible capture currently means a new, incomplete root task whose creator has
an applicable grant at insertion time. Existing tasks and subtasks are not
backfilled. Editing an existing title does not enqueue another paid analysis.
Applying a suggestion does not enqueue itself. Task creation still works for
ordinary free accounts and when Jev is unavailable or disabled.

### Calendar interpretation

Clients send `captureContext` with the original `capturedAt`, IANA `timeZone` and
`source` (`app`, `web`, `watch`, `shortcut`, `mcp`, `daemon`, or `api`). The mobile
mutation stamps this before its offline queue; shortcut retries retain the same
payload. Legacy clients can omit metadata: project/duplicate suggestions still
work, but dates are not guessed without a timezone. Context is immutable after
creation. Optional `lockedFields: ['project', 'date']` lets clients preserve an
explicit Inbox/no-date selection as distinct from an untouched default.

English date phrases are parsed with Chrono against capture time, with forward
interpretation for omitted dates/years. Temporal performs calendar validation and
conversion in the **target date's** IANA timezone, including DST. For a capture
on 23 September 2026 in India:

- “Walk Sunday at 6 pm” can propose 27 September at 18:00 Asia/Kolkata.
- “File taxes, due 13 Nov” produces a 13 November 2026 date candidate.
- A date-only deadline stays marked `date`; a specific time is marked `time`.
  Task details retain the original calendar date/timezone when displaying it.

Jev selects whether a candidate is actually the requested deadline. It cannot
invent a date or perform the calendar arithmetic. Numeric dates such as `03/04`,
missing AM/PM such as `Sunday at 6`, date ranges, recurring rules, timezone
abbreviations and ambiguous/nonexistent DST times are declined. Complex or
multiple-task requests stay saved verbatim for manual clarification. The current
parser is English; multilingual interpretation remains future work. General task
lists still use the existing due-date presentation; the detailed view shows the
captured date/timezone.

### Context and confidence

The worker sends the task title, capture time/timezone, up to 20 writable project
names/descriptions (descriptions capped at 300 characters), up to 15 overlapping
open task titles/dates, and up to four code-produced date candidates. Duplicate
candidates come from the newest 200 accessible root tasks, so older or differently
worded duplicates can be missed. No notes, journal, audio or credentials enter
this state. The provider receives this bounded context, not only the new title.

All selected IDs must be from those candidate lists. Company-funded analysis is
restricted to that company's projects/tasks and excludes personal Inbox context.
Read and write permissions are checked again when reviewing/applying proposals.
Only the capturing user sees the saved analysis, even for shared tasks.

The current suggestion thresholds are 0.90 for single-task intent, 0.95 for project
and date, and 0.98 for duplicates, using provider **confidence**, not the winning
option's probability. Missing confidence or an unclear answer is declined. These
are conservative starting values for suggestions requiring review, not calibrated
permission for unattended changes. Clear requests can still receive no suggestion.

## Access and allowance

Ordinary free accounts get no Jev calls. A server-managed `smart_capture` grant
provides access independently of payment and organization permissions:

- `subscription`: individual or organization access backed by a paid arrangement.
- `complimentary`: access gifted to friends/family or another named recipient.
- `sponsored`: access funded for a user or organization, including the company team.

Each grant records one user or organization, monthly limit, optional per-member
limit, grantor, reason, start, optional expiry and revocation. Organization access
also requires active membership. Membership alone does not grant personal Inbox
analysis; give that user a personal grant if intended. For organization work,
the company grant takes precedence over a personal grant, with no silent fallback
to personal allowance when the company pool is exhausted.

One bundled capture uses one operation. Shared database locks enforce pool/member
limits across API replicas. Periods reset at the start of each **UTC calendar
month**, not the subscription anniversary. A service-wide daily UTC request cap
includes failed/refunded reservations as a separate spending control.

Successful analysis consumes allowance even if the user later edits/deletes the
task or dismisses the result. Resolved provider failures release user allowance;
the daily cap still includes the attempt. An expired worker lease marks an
indeterminate request failed and keeps its reservation, rather than retrying a
potentially billed call. Task deletion erases saved suggestion/undo content but
retains the usage record. There are no automatic retries or rollover replays of
skipped captures. New captures can use the next period's allowance.

Provider token usage, reported cost and client latency are stored separately from
product units. Missing cost means unknown, not free. Grant replacement is an
operator action and starts a new grant's allowance; revoke/regrant is not a
customer-accessible way to reset usage. Payment webhooks, plan prices, grant-edit
UI and automated company invoicing are intentionally still #458 work. The API
allows operators to list, create and revoke grants; it does not verify payment.

## Server rollout

Nothing in this change deploys the API, runs a production migration, installs a
production key, or grants access to existing users. The feature is off by default.

1. Apply migration `packages/db/drizzle/0045_smart_capture.sql` using the normal
   deployment migration process **before** starting the updated API. It adds
   task metadata, grants, the outbox, and atomic claim/review functions.
2. Build the workspace dependencies and updated API. `@lucidity/decisions` is a
   lightweight package; the backend does not load daemon/chat executor SDKs.
3. Provision `AI_GATEWAY_API_KEY` as a server secret for the intended Vercel team.
   Set `JEV_CAPTURE_DAILY_LIMIT` to an explicit positive cap. Add stable Lucidity
   operator UUIDs to `LUCIDITY_BILLING_ADMIN_IDS` (comma-separated).
4. Create a limited test grant through the authenticated operator API, then set
   `JEV_CAPTURE_ENABLED=true` and restart the API. The worker runs in the persistent
   API process. Invalid enabled configuration fails startup; disabled configuration
   does not read credentials or start requests.
5. Release the client changes and verify real captures on devices before expanding
   access. WatchOS source is absent from this checkout: its producer should supply
   capture metadata when creating the task. Its existing daemon transcription
   dependency is unchanged; this backend integration does not make that offline.

Operator endpoints (all require existing Lucidity authentication; only configured
operators may manage grants):

```text
GET  /api/smart-capture/access?project_id=<optional-project-uuid>
GET  /api/smart-capture/grants/
POST /api/smart-capture/grants/
POST /api/smart-capture/grants/<grant-uuid>/revoke
GET  /api/tasks/<task-uuid>/analysis
POST /api/tasks/<task-uuid>/analysis   { "action": "apply" | "dismiss" | "undo" }
```

Example grant body for a synthetic or deliberately selected test user:

```json
{
  "userId": "<stable-lucidity-user-uuid>",
  "source": "complimentary",
  "monthlyLimit": 100,
  "reason": "Initial smart capture pilot"
}
```

Use `organizationId` instead of `userId` for an organization pool and optionally
supply `memberLimit`. Start/expiry values are ISO timestamps. Existing active or
expired-but-unrevoked grants must be revoked before replacement. Organization
owners and client-supplied payment metadata cannot grant premium access.

Setting `JEV_CAPTURE_ENABLED=false` and restarting stops new provider work while
preserving ordinary capture and existing review results. Eligible captures can
queue while the worker is disabled; on re-enabling, unchanged queued tasks are
processed against current grants and quotas. Leave the additive schema in place
when disabling the feature.

## Client transport and local evaluation

`packages/decisions` exports the typed `DecisionClient`, `JevDecisionClient`,
confidence gate, calendar parser and capture analyzer. Runtime re-exports them
for existing daemon tools. Vercel endpoint/model:
`POST https://ai-gateway.vercel.sh/v1/evaluate`, `typesafe-ai/jev`.

The default deadline is 2,000 ms including response-body reading. Requests over
128 KB, redirects, malformed distributions and out-of-vocabulary answers are
rejected. Failures expose safe categories, never raw provider errors or secrets.
The Gateway model name is an alias, not proof of a pinned underlying Jev version.

The explicit daemon evaluation CLI uses `AI_GATEWAY_API_KEY`, or on macOS the
Keychain service `Vercel AI Gateway`, account `vercel-ai-gateway`. It never changes
keys, login state, daemon settings or tasks. Starting the daemon does not call Jev.
A Vercel key belongs to the team that issued it; switching CLI login does not
change that ownership.

```sh
pnpm --filter @lucidity/runtime... build
pnpm --filter @lucidity/daemon exec tsx src/index.ts decisions smoke
pnpm --filter @lucidity/daemon exec tsx src/index.ts decisions evaluate /absolute/path/request.json
```

The six-case intent smoke test checks connectivity, not capture quality. A JSON
evaluation file supplies `state` and `questions` in the Gateway evaluation format.
Use synthetic data for development; these requests are billed to the key's team.

## Verification and remaining work

Tests cover date arithmetic/DST, confidence/response validation, free-user gating,
shared quota races, grant revocation, company isolation, provider failure/recovery,
quick-capture idempotency, concurrent apply, undo, manual edits and task deletion.
The API suite runs against real migrations in an isolated local PostgreSQL DB.
Native Swift tests verify capture metadata and identical retry payloads.

Validation on 24 September 2026: 230 API tests, 250 mobile tests, 178 runtime
tests, 86 shared tests, 14 MCP tests, 13 decision tests and 3 credential tests
passed, along with 10 native Swift tests. Mobile/API/daemon type checks, the web
production build and a clean local npm archive installation passed. The Android
twin audit reports the same 26 missing twins and two missing icons as the starting
revision; this change adds an Android twin for its new review section. Full
native-device UI validation and watchOS validation have not been performed.

Live synthetic evaluation exposed an overly broad intent question. Restricting it
to the new task improved suggestions without changing the field thresholds. A
second set of ten new examples produced useful project/time proposals and declined
multi-task instructions, injection, recurring-date conversion and ambiguous dates.
Some otherwise clear dates still failed the confidence gate. This small check is
not a production accuracy or latency benchmark; wider held-out multilingual/device
validation is needed before automatic application or broad rollout.
The second set's ten requests took 427–798 ms (median 499 ms), including network
time; this does not measure queue delay, transcription or visible client latency.

The remaining ideas stay on #457: fast task search/update/completion commands,
calibrated automatic Inbox organization, richer recurrence/clarification, activity
labels, and movie identification with verified poster artwork and a Deck card
linked to the original task. “Watch Piku with Preeti” preserves that text and never
silently assigns Preeti as a Lucidity user. Quotas for reasoning/media, payment
integration and a grant-management UI stay on #458.

## References

- [Vercel evaluation API](https://vercel.com/docs/ai-gateway/modalities/evaluation)
- [Jev availability through Gateway](https://vercel.com/changelog/ai-gateway-now-supports-typesafe-clients-and-http-api-for-jev)
- [TypeSafe confidence](https://docs.typesafe.ai/confidence)
- [Jev limitations](https://docs.typesafe.ai/model-jaggedness/jev-1.13)
- [Chrono](https://github.com/wanasit/chrono)
- [Temporal ZonedDateTime](https://tc39.es/proposal-temporal/docs/zoneddatetime.html)
