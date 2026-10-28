# Direct messaging safety

Implemented for task #494 on 9 October 2026. This document describes the code on
the implementation branch. The API side went to production on 11 October (see
Deployment record below); the mobile screens have not shipped in a build yet. Public/shared-project content still needs its own
abuse coverage before the broader App Store safety gate can close.

## User behavior

The conversation header and other people's profiles open Messaging safety. A user
can block someone there and manage their list in Settings → Blocked people. A
block removes any connection/request and stops new DMs, reconnection, typing and
read receipts in both directions, including previously open conversations. Only
the blocking person can undo their block; unblocking does not reconnect them.
Existing messages remain available to report. Shared project permissions and
organization membership are unaffected.

Touch and hold an incoming message to report it. The reporter selects a reason
and can provide up to 2,000 characters of context. Reports are idempotent and
limited to 20 new reports per account/day. Only a participant can report a DM
they received. Other users and organization administrators cannot read reports.
Submitting a report does not automatically block or punish its author.

New sends pass a local English phrase filter for a limited set of explicit
threats/slurs and a per-process rate limit (60/minute). This is a baseline, not
comprehensive contextual or multilingual filtering. No filtering provider
receives message content. Rejected sends keep the draft for editing/retry.
Client-generated message IDs cannot retrieve another sender's message.

Blocks, sends, connection changes and moderation writes use one Postgres advisory
transaction lock; live delivery occurs only after commit. This deliberately
serializes this small write surface. Monitor transaction latency as usage grows
and replace it with correctly ordered per-user locks if required. Other API
surfaces do not acquire this lock. Older mobile clients still receive server-side
block/filter enforcement but need the new UI to manage safety settings.

## Operator workflow and deployment

1. Apply database migration **0065_messaging_safety.sql** before deploying the API.
   It adds blocks, private report evidence and messaging restrictions. Do not drop
   these tables during a code rollback; preserve reports and active restrictions.
2. I review reports myself, with `dev@opencore.in` as the contact for safety help
   and appeals (decided 9 October). The target is to check the queue daily and
   answer ordinary reports within 24 hours, urgent threats first. There is no
   backup reviewer yet, and nothing alerts me when a report arrives, so the daily
   check is manual until a queue notification exists.
3. Set `LUCIDITY_MODERATOR_USER_IDS` to the comma-separated **Lucidity user UUIDs**
   of authorized reviewers (my own account to start with). The default is an empty allowlist: no reviewer has
   access. Neither organization roles nor knowledge of a report ID grant access.
   Use a dedicated operator account/token and store credentials outside Git.
4. Deploy the API, including the report-retention worker and policy text, then
   release the mobile code on the intended channel. The worker expires reports
   after 90 days on startup and hourly. Account deletion removes identity links from retained reports, plus blocks
   and restrictions. Report evidence still expires after 90 days. A remaining restriction
   does not expire with its originating report. Support must review appeals.
5. Exercise the full report/review/block flow with disposable users on the actual
   deployed candidate, verify operator access, expiry monitoring and both iOS and
   Android clients, then record rollout evidence on #494. Do not close the release
   gate based only on the synthetic UI preview or local database checks.

The repository includes an explicit operator CLI:

```sh
# Set LUCIDITY_API_URL and LUCIDITY_API_TOKEN from private operator configuration.
node apps/api/scripts/moderate-messages.mjs list
node apps/api/scripts/moderate-messages.mjs list open BEFORE_REPORT_UUID
node apps/api/scripts/moderate-messages.mjs dismiss REPORT_UUID "Reason after review"
node apps/api/scripts/moderate-messages.mjs remove REPORT_UUID "Reason after review"
node apps/api/scripts/moderate-messages.mjs restrict REPORT_UUID "Reason after review"
node apps/api/scripts/moderate-messages.mjs restore USER_UUID
```

List returns up to 50 reports; pass the last ID for the next page. Review the
reported text and context privately. Dismiss a non-actionable report, remove an
offending message, or remove it and restrict the author's direct messaging and
new connection requests. Review actions store the reviewer, note and timestamp.
Removal replaces message content; report evidence remains until expiry. Existing
clients reconcile on their next fetch, so already displayed text may remain until
the conversation is refreshed. Restoration removes a messaging restriction; it
does not remove personal blocks or restore removed messages. Record appeal and
restoration reasons in the private support case (the restore endpoint does not
yet retain an independent audit event). Do not paste report evidence into task
comments, public issues or shared logs. Keep API tokens out of command arguments.

Contact support is available in the mobile safety screen. No email is sent
automatically, no queue alert has been scheduled, and the production allowlist
holds only my account. Review response, appeals and shared-content
coverage remain operational/release responsibilities.

## Deployment record

11 October 2026: migration 0065 applied to production Neon (journal 66 to 67 rows,
13 messages and 2 connections unchanged). `LUCIDITY_MODERATOR_USER_IDS` set to my
account, with the previous `api.env` kept beside it on the host. API release
`c3b1e6dc8b468c9864cfac43e4f3bc7d72b87801` built from this branch before the merge
and deployed with `infra/api/deploy.sh`: TypeScript built locally, Linux
dependencies hard-linked from release `96575965` since no lockfile or manifest
changed. The previous release stays on the host for rollback.

Checked live afterwards: the new routes answer 401 without a token, the privacy
and terms pages carry the new text, the review queue reads as my account and is
empty, and blocking then unblocking a test account round-trips through the
transaction path. No report has been filed or reviewed in production, and no
mobile build with the safety screen has been installed.

## Verification

`apps/api/src/routes/messagingSafety.integration.test.ts` exercises the real
migrations and routes against a disposable local Postgres: bidirectional blocks,
pending requests, concurrent block/send, reporting permissions, moderator
authorization, evidence retention and account deletion. The retry regression and
filter tests cover unauthorized message IDs and a small corpus of abusive and
innocent text. `apps/mobile/scripts/messaging-safety-preview` renders the real
native safety screen with synthetic API responses, including a failed first
report submission. It cannot prove production delivery or operator response.

## Public and shared content (#508)

The existing moderator queue now also accepts `POST /api/messaging-safety/content-reports`
with `{id, contentType, contentId, reason, details}`. Supported types are `profile`,
`organization`, `project`, `task`, `comment`, `notification`, `task_event`, and `standup`.
`GET /api/messaging-safety/content/:type/:id` checks access before returning a preview.
Message reports accept both DMs and standup messages, only for participants.

The server snapshots an allowlist of the visible text and avatar URL. It never
accepts client-supplied evidence or snapshots email addresses, sign-in IDs,
organization invitation tokens, member lists, or an entire project. Avatar URLs
are evidence references; images themselves are not downloaded or retained.
Project/task/comment/history access uses the same authorization as normal reads,
including private requests and deleted tasks. Activity notifications belong only
to their recipient. The combined limit is 20 new reports per person per day.
Retries deduplicate open reports; a new report may be filed after moderation.

Moderators can redact a reported surface or dismiss it. Shared work and memberships
survive redaction. A shared object's creator is not a reliable last author, so
restriction is offered only for profiles, comments and messages; it continues to
stop direct contact, not shared-project access. A profile report stores its user
link only in the nullable account FK so account deletion removes that link too.
All evidence follows the existing 90-day retention policy. Review related copies
and history separately when abusive text has been copied to another surface.

Migration `0081_shared_content_reports.sql` and the API must land before the mobile
Report actions. Verify a non-moderator cannot read the queue and exercise reports
with view-only membership, revoked membership and a real allowlisted operator on
the release candidate. Local integration tests use synthetic users and data.

Mobile entry points: Report profile beside Messaging safety; Report organization
on the public profile and management screen; Report project in the project header;
Report task and Report comment in task details (including the focused comment view);
Report request in procurement details; Report activity on notifications and task
history; Report on a standup header and Report message below incoming updates.
Connection requests already open the sender profile. Signed-in invitation previews
link to reports for the sender profile and organization whose fields they display.

The shared report form obtains the author from the authorized server preview,
reuses the existing reason/details flow, handles load/submission errors, and keeps
a stable report ID for retries. Where there is a known author it also exposes the
existing block control. Objects with multiple editors do not guess an author.
Deploy the API first; invitation IDs are optional for older API compatibility.

27 October validation: API build, mobile type check, 15 report/safety integration
checks, seven organization privacy checks and the full iOS JavaScript export passed.
Focused mobile lint had no errors (seven existing warnings). A fresh iOS simulator
build subsequently passed report failure/retry, known-author block/unblock,
unavailable-content, and light/dark/large-text checks. See
[27 October validation](release-readiness-2026-10-27.md) for evidence and limits.
Procurement's Android sheet remains an existing placeholder.
