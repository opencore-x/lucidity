# Jev task capture

Decision recorded on 24 September 2026: production Jev requests run in the
**Lucidity backend**, using a server-held Vercel AI Gateway key. Phones, watch
clients, shortcuts and MCP create tasks through Lucidity; they never receive the
provider key. The daemon's Keychain-backed CLI remains a development evaluation
tool. Claude/Codex continue to handle reasoning, writing and complex operations.

Tracking: Lucidity **#457** (M2, intentionally open for ideas and decisions) and
**#458** (M11, Free/Pro access and quotas). This implementation is the first capture
slice, not the complete task-command router, billing product or movie card.

The 27 September 2026 idle-polling incident and the switch to task-triggered worker wakeups are recorded in [GitHub issue #405](https://github.com/opencore-x/lucidity/issues/405), including validation and pending production observations.

## Implemented behavior

1. Save the task immediately through the existing API. A database trigger creates
   one durable analysis job for an eligible new root task in the same transaction.
   This covers app/web captures and the native quick-capture receipt/insert with
   capture metadata; internal and already-interpreted task producers are excluded.
   Retried operations do not create extra tasks or analysis jobs.
2. A background API worker reserves quota, rechecks access and calls Jev once with
   bundled intent, project, date and duplicate questions. Task creation does not
   wait for this request. No automatic reasoning-model fallback runs on failure.
   Successful task writes wake the worker. Once the queue drains, it stops polling;
   deferred jobs wake at their stored deadline or provider cooldown. Startup and
   hourly reconciliation recover durable jobs after a crash or a write on another
   replica. This allows Neon to suspend between captures and maintenance sweeps.
3. The task details in iOS, Android and web show suggested project/date fields and
   possible duplicates. The creator can **Apply**, **Dismiss**, open the duplicate,
   or **Undo** an application. Applying never deletes or merges another task.
4. A database revision protects intervening edits. Apply and undo lock the task
   and job atomically. An edited task, newly added subtask, or unavailable project
   cannot receive an obsolete suggestion. Explicitly supplied project/date fields
   are preserved. No automatic title rewriting, reminder or priority change occurs.

Eligible capture currently means a new, incomplete root task whose creator has
an applicable grant at insertion time and valid capture metadata from `app`, `web`,
or `shortcut`. Tasks with both project and due date, procurement tasks, completed
tasks and subtasks are excluded. Metadata-less legacy and internal producers
(Journal proposals, agents, MCP and Watch through MCP) do not enqueue. A future
raw-capture producer may explicitly supply `analyze: true` with original metadata;
`analyze: false` always opts out. Existing tasks are not backfilled. Editing an existing title does not enqueue another paid analysis.
Applying a suggestion does not enqueue itself. Task creation still works for
ordinary free accounts and when Jev is unavailable or disabled.

### Calendar interpretation

Clients send `captureContext` with the original `capturedAt`, IANA `timeZone` and
`source`. App/web mutations stamp it before sending; shortcut network retries
retain the same payload. Legacy clients can omit metadata and save normally,
without enqueueing Jev. Context is immutable after creation. Both app/web hooks
send `lockedFields` for supplied project/date fields, including explicit null
(Inbox/no date); omitted fields remain eligible. Creating from the Inbox view uses default
placement and can receive project suggestions; actively selecting Inbox still
locks placement. Suggestions require Apply before moving a task. Subsequent manual edits invalidate saved suggestions.

English date phrases are parsed with Chrono against capture time, with forward
interpretation for omitted dates/years. Temporal performs calendar validation and
conversion in the **target date's** IANA timezone, including DST. Omitted years
and weekdays roll by calendar day; an afternoon capture does not move a date-only
deadline that is today into next year/week. Dotted AM/PM clocks and relative hours
are supported. A past month/day is not rolled into an inferred deadline more
than 300 days away: recently missed deadlines are declined unless the year is
explicit. Past deadlines are declined at capture, processing and apply time. For a capture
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

All selected IDs must be from those candidate lists. Personal grants analyze
the creator's Inbox and owned personal projects. Their project candidates are
every project the creator can write to, including company projects and colleagues'
shared projects, so "prep Neucleosoft invoice" can suggest the Neucleosoft
project. Projects the creator does not own are sent as a name only: never their
descriptions, and never their tasks as duplicate candidates. Decided on 24
September 2026 after the stricter "no company data at all" rule meant an Inbox
capture could never be filed into a company project; an organization admin
switch to turn this off comes before outside teams join. Tasks captured inside a
company project still require that organization's grant. Company-funded analysis
is restricted to that company's projects/tasks and excludes personal Inbox
context. Project context is omitted when placement is
locked. Procurement projects and request tasks are excluded from candidates.
Private requests and their descendants also follow request visibility in general
task lists, direct reads/writes, search, comments and public project links.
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
also requires active membership with a non-guest role. Membership alone does not grant personal Inbox
analysis; give that user a personal grant if intended. For organization work,
the company grant takes precedence over a personal grant, with no silent fallback
to personal allowance when the company pool is exhausted.

One bundled capture uses one operation. Shared database locks enforce pool/member
limits across API replicas. Periods reset at the start of each **UTC calendar
month**, not the subscription anniversary. A service-wide daily UTC request cap
counts indexed provider-attempt reservations as a separate spending control.

Successful analysis consumes allowance even if the user later edits/deletes the
task or dismisses the result. Resolved provider failures release user allowance;
the daily cap still includes the attempt. An expired worker lease marks an
indeterminate request failed and keeps its reservation, rather than retrying a
potentially billed call. Task deletion erases saved suggestion/undo content but
retains the usage record. Authentication/billing failures pause all workers for
15 minutes; rate limiting starts at 30 seconds, with exponential backoff up to an
hour. Those jobs remain pending and do not consume user allowance. Provider 5xx,
network errors, timeouts and malformed responses also pause all workers starting
at 30 seconds, doubling on further failures up to an hour. Their attempted jobs
remain terminal because replay could pay twice; untouched captures wait for
recovery. A later failure cannot shorten an existing longer pause, and a late
in-flight success cannot reset a newer cooldown. Actual failed
provider attempts still count toward the daily spending cap. Hitting that cap
keeps jobs pending until the next UTC day. Monthly-quota skips are terminal; new
captures can use the next period's allowance. Pending jobs can use a replacement
grant after the old grant is revoked.

Provider token usage, reported cost and client latency are stored separately from
product units. Missing cost means unknown, not free. Grant replacement is an
operator action and starts a new grant's allowance; revoke/regrant is not a
customer-accessible way to reset usage. Payment webhooks, plan prices, grant-edit
UI and automated company invoicing are intentionally still #458 work. The API
allows operators to list, create and revoke grants; it does not verify payment.

## Server rollout

The feature is off by default. Render auto-deploys `main`, and the API start
command (`node dist/index.js`) does **not** run migrations. Disabling Jev does not
protect task reads from missing schema columns. **Apply the production migration
before merging the API change.** There is no automatic deployment migration step.

1. Review the final branch and verify the production database already records
   Watch migration `0045_watch_voice_capture`. The new migration is
   `packages/db/drizzle/0046_smart_capture.sql`; its snapshot extends Watch's 0045
   and retains `watch_capture_credentials`. Preserve the handwritten functions
   and triggers when regenerating metadata: `db:generate` cannot recreate them.
2. From the approved release checkout, with the intended Render production
   `DATABASE_URL` supplied securely to the migration process, run
   `pnpm --filter @lucidity/db db:migrate`. Verify the Drizzle ledger records 0046,
   all four capture tables/functions exist, and existing Watch credentials and
   ordinary task operations still work. The migration is additive and old API
   writes remain compatible. Do not use `db:push` or remove Watch's migration.
3. Only after that succeeds, merge/deploy the reviewed API with
   `JEV_CAPTURE_ENABLED=false`. Build its workspace dependencies, including
   `@lucidity/decisions`; the backend does not load daemon executor SDKs.
4. Supply the server-only `AI_GATEWAY_API_KEY`, explicit positive
   `JEV_CAPTURE_DAILY_LIMIT`, and stable operator UUIDs in
   `LUCIDITY_BILLING_ADMIN_IDS`. A staged Render environment update becomes live
   on the next deployment, including auto-deploys triggered by unrelated merges.
5. Use a human operator Clerk session to create one small pilot grant, then enable
   `JEV_CAPTURE_ENABLED=true` and restart. Invalid provider settings log a sanitized
   reason and disable Jev while the rest of the API continues running. Local
   workers against non-loopback databases also require the explicit
   `JEV_CAPTURE_ALLOW_REMOTE_DATABASE=true` override; [Render sets `RENDER=true`](https://render.com/docs/environment-variables#render).
   Verify which database a developer `.env` targets before enabling local work.
6. Release clients after the API. The Swift Shortcut change requires a native
   build; the JS review UI can use the existing runtime. Native capture can fall
   back to the old title/operation-ID payload after a definite legacy 400, but
   never after uncertain delivery. Older clients still save tasks but receive no
   analysis without metadata; the pilot needs the updated JS clients and, for
   Shortcuts, the new native build. Test Apply/Dismiss on iOS/Android devices.
   Watch voice capture remains on its merged daemon/Lucid/MCP path and is excluded
   from Jev. Preserving Watch recording time/timezone through that strict protocol
   and implementing the direct fast path remain #457 work.

Operator endpoints (grant routes require a human Clerk session for a configured
operator; long-lived `luc_` API keys are rejected even for an operator):

```text
GET  /api/smart-capture/access?project_id=<optional-project-uuid>
GET  /api/smart-capture/grants/
POST /api/smart-capture/grants/
POST /api/smart-capture/grants/<grant-uuid>/revoke
GET  /api/tasks/<task-uuid>/analysis
POST /api/tasks/<task-uuid>/analysis   { "action": "apply" | "dismiss" | "undo" | "acknowledge" }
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
`acknowledge` closes an applied review via Done; `dismiss` cannot hide an unchanged
applied result, so a racing Apply/Dismiss leaves Undo available.

Setting `JEV_CAPTURE_ENABLED=false` and restarting stops new provider work while
preserving ordinary capture and existing review results. Eligible captures can
queue while the worker is disabled; on re-enabling, unchanged queued tasks are
processed against current grants and quotas. Clients do not poll disabled workers
and honor the shared cooldown while the provider is paused. Leave the additive schema in place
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

## Act commands

What Fast mode understands today, phrase by phrase, is in `docs/fast-mode.md`. This
section is the design history.

Added 25 September 2026. The Lucid button has two modes. Ask opens the voice
overlay and talks to Lucid on the computer. Act opens a small glass pill above the
tab bar and carries out one instruction in the app: go to a screen, open a task,
project or milestone, add a task or project, complete, reopen or start a task,
change its date, move it to a project or the Inbox, or list what is due. The word
Jev appears nowhere in the app.

`POST /api/commands` interprets; the phone executes. The API gathers what the
instruction could be about: the rows the focused screen published in drawn order
(`hooks/useCommandScreen.ts`), tasks the previous steps touched, tasks sharing its
words, tasks added, completed or due on the days it names, and recent and due work,
up to 60 readable tasks, 40 writable projects and 20 milestones. One Jev call picks
the action, destination, item, placement, a code-computed date and a title variant.
Titles are the person's own words with command words, the applied date and the
placement phrase removed, so "add buy milk tomorrow to groceries" saves "Buy milk".
Nothing is invented: a title variant that would drop the words for a field that is
not being applied is refused.

The phone runs the step through the same React Query mutations as its buttons, so
lists update optimistically, and everything one instruction did undoes together.
An instruction with several clauses ("go to projects, open lucidity and show me the
first task") is split where a new command verb starts. The whole text and the first
clause are evaluated in parallel, Jev decides whether to split, and the remaining
clauses run one at a time after the next screen has published its rows. Anything
Jev is unsure about becomes up to three tappable choices, never a guess, and
questions or planning are offered to Lucid as a spoken turn.

Starting thresholds sit below capture's because every step is visible and undoable:
0.65 for the action, 0.8 for the item and destination, 0.85 for placement and date.
An item named word for word needs 0.5. Tried against real data, Jev was usually
right but often under the bar when a name was ambiguous ("Lucidity" is also the
app), which is what the word-for-word rules settle.

Commands need the same `smart_capture` grant and count against the same daily cap.
A 3-step instruction makes about four calls. The gateway answered bursts of
back-to-back calls with 503 or 429 (3 of 12 failed, spaced calls all passed), so the
route retries twice with 350 and 900 ms of backoff and meters every attempt. Each
call took 0.5 to 1.4 s. `JEV_COMMAND_DEBUG=true` logs every answer and confidence.

Timed on 25 September 2026 in the simulator, typing what a transcript of natural
speech would say, against a local API on the Mac using the production Neon database
in Singapore. "Take me to my projects, open Lucidity and show me the first task in
it" ran as three steps. Taking me to Projects took 3.5 s from sending to the step
coming back, of which 2.3 s was gathering candidates and 1.2 s Jev. Opening Lucidity
took 2.4 s (1.6 s and 0.8 s), then 2.7 s waiting for the project screen to load its
195 tasks. Showing the first task took 2.5 s (1.6 s and 0.9 s). Carrying each step
out took 0.05 to 0.13 s. End to end that is about 12 s, and most of it is this
setup: a database round trip from the Mac to Singapore is about 87 ms and gathering
makes about a dozen of them.

On production the API runs in Singapore next to the database, so gathering should
drop to a tenth of a second or two. That puts a step at roughly 1.2 to 1.8 s and the
three-step instruction at about 4 to 6 s including screen loads. This is an
estimate, not a measurement; the first real numbers will come from the phone. Jev
itself took 0.8 to 1.2 s per call when its hosts were not busy, and 2.3 to 4.8 s
when it was retrying after a 503. The on-device transcription time after speaking
was not measured, because the simulator cannot run the speech model.

Going to a screen or opening a project or milestone by name no longer involves the
API. The phone matches the instruction against the screens it knows and the projects
and milestones it has cached (`resolveLocalCommand` in
`packages/shared/src/commandLocal.ts`) and carries it out in 1 to 3 ms. Anything
more than a place, or a name that could mean two things, still goes to Jev. In the
same three-step run, going to Projects and opening Lucidity each took 1 ms, and only
"show me the first task in it" went to the API, where gathering now takes 0.8 s from
the Mac instead of 1.6 to 2.3 s because its queries run in parallel. What is left is
the project page loading its own 195 tasks, which took over four seconds in the
simulator's debug build, and Jev itself at 0.8 to 1.8 s. Pushed screens such as a
project page have no tab bar, so there is no Lucid button to start Act from there
yet.

## Verification and remaining work

Tests cover date arithmetic/DST, confidence/response validation, free-user gating,
shared quota races, grant revocation, company isolation, provider failure/recovery,
quick-capture idempotency, concurrent apply, undo, manual edits and task deletion.
The API suite runs against real migrations in an isolated local PostgreSQL DB.
Native Swift tests verify capture metadata and identical retry payloads.

The API suite has two known intermittent failures inherited from main: Journal
acceptance/freeze concurrency and procurement sweep timing. An earlier 254/254
run was one passing run, not evidence of a consistently green suite; independent
re-review produced 253/254 twice with different failures. Record those failures
separately from Jev regressions instead of rerunning until a green result.

The original implementation's 230 API-test report preceded the Watch/main merge.
The review fixes add regressions for private requests, organization context,
producer eligibility, guest allowances, shared failure backoff, deferred daily
caps, human-only grants, legacy native payloads, explicit field choices, and
shutdown with a real room WebSocket. A separate disposable-database upgrade check
uses the official Drizzle migrator from Watch 0045, preserves a seeded Watch
credential/task, applies 0046 and reruns it without changes. Full native-device UI
validation and the deferred Watch fast path are not covered by those checks.

Live synthetic evaluation exposed an overly broad intent question. Restricting it
to the new task improved suggestions without changing the field thresholds. A
second set of ten new examples produced useful project/time proposals and declined
multi-task instructions, injection, recurring-date conversion and ambiguous dates.
Some otherwise clear dates still failed the confidence gate. This small check is
not a production accuracy or latency benchmark; wider held-out multilingual/device
validation is needed before automatic application or broad rollout.
The second set's ten requests took 427–798 ms (median 499 ms), including network
time; this does not measure queue delay, transcription or visible client latency.

The remaining ideas stay on #457: calibrated automatic Inbox organization, richer
recurrence/clarification, activity labels, and movie identification with verified
poster artwork and a Deck card linked to the original task. “Watch Piku with Preeti”
preserves that text and never silently assigns Preeti as a Lucidity user. Quotas for
reasoning/media, payment integration and a grant-management UI stay on #458.

## References

- [Vercel evaluation API](https://vercel.com/docs/ai-gateway/modalities/evaluation)
- [Jev availability through Gateway](https://vercel.com/changelog/ai-gateway-now-supports-typesafe-clients-and-http-api-for-jev)
- [TypeSafe confidence](https://docs.typesafe.ai/confidence)
- [Jev limitations](https://docs.typesafe.ai/model-jaggedness/jev-1.13)
- [Chrono](https://github.com/wanasit/chrono)
- [Temporal ZonedDateTime](https://tc39.es/proposal-temporal/docs/zoneddatetime.html)
