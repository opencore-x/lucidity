# Contextual reminders and follow-ups (LUCI-518)

Explicit Lucid requests in comments and messages can create a private reminder
linked to an exact source. This extends [discussion invocations](lucid-invocations.md);
it does not change repository routing or enable ambient conversation assistance.
LUCI-519 remains a separate design task.

## Behavior

The API recognizes bounded reminder/follow-up requests before sending general
discussion work to a daemon. It resolves “this” and “last message” from accessible
source IDs, including an explicitly replied-to message. Ambiguous people,
references, times and conditions leave a durable **Needs details** record. A
complete, unconditional reminder can schedule immediately. The device supplies
its IANA timezone; there is no server-timezone fallback. Ambiguous DST wall times,
nonexistent times and vague periods such as “afternoon” require an exact choice.

Only the invoker can read or change the private record. The source thread shows a
generic acknowledgement and its owner can open **Private follow-up**. Settings
also lists the latest 100 private follow-ups. The editor supports source, text,
time, condition, rescheduling, cancellation and manual resolution. It keeps a
failed save's edits across navigation in an account-scoped in-memory cache for up
to 30 minutes; unsaved edits are not persisted across app termination.

The v1 default is a personal reminder. Draft mode stores text the user writes or
edits, with **Copy draft** and **Open source** for review. It does not generate a
draft or send a message automatically, including for an explicit “send” request.
The editor explains this before saving. Follow-up details and draft text never
become a shared Lucid reply or a push-notification body.

Conditional resolution uses explicit evidence: the selected person uses **Reply**
on the selected source, the selected task completes, or the owner marks the
follow-up resolved. An unrelated message, an agent reply or another person's
reply does not qualify. This is the conservative implementation choice; semantic
judgement of whether ordinary prose answers a question is not enabled.

## Persistence and delivery

`lucid_followups.id` is the invocation ID, giving one logical follow-up per
invocation. Revision checks and command IDs make repeated saves idempotent and
reject stale edits. Source hashes, task/conversation scope, account access and
social restrictions are checked on private reads, updates and dispatch. A changed
or inaccessible source returns an understandable state with its content removed.

The existing reminder outbox handles device registration, leases, retries and
provider receipts. There is one delivery row per device and follow-up revision;
rescheduling invalidates older rows. Immediately before sending, dispatch rechecks
source access, device ownership and conditional resolution under the existing
source/social mutation locks. Restarts recover abandoned leases. Work more than
one hour late expires visibly instead of sending an arbitrarily old reminder.

Push payloads contain generic text and opaque follow-up/account/delivery IDs.
Opening a notification fetches the private record again and checks its owner
before navigating to the exact source. Drafts and unavailable sources open the
private editor. The lifecycle handles both a listener response and the response
retained by the OS while the app was closed.

“Sent for delivery” means the provider accepted the send, not that the user saw
it. The existing transport is at least once: a provider acceptance followed by a
lost response can produce a duplicate notification on retry. No new exactly-once
push guarantee is claimed. The API still requires `REMINDER_PUSH_ENABLED`; the
editor clearly reports when server delivery is disabled. A registered device,
notification permission and eventual connectivity are also required.

## Validation and rollout

Local checks use disposable PostgreSQL and synthetic accounts, source content,
devices and push responses. They cover duplicate creation and commands, stale
revisions, cross-account/source access, deletion and blocks, source edits,
cancel/reschedule, reply/task/manual suppression, unrelated and agent messages,
expired work, abandoned leases and retry-time resolution. Parser checks cover
timezone and DST boundaries. Existing task-reminder tests remain in the suite.
Passing suites contain 24 invocation/private-API tests, 16 delivery tests, four
parser tests, six daemon tests and eight mobile view tests. Relevant package
builds, mobile types and full Expo lint passed; lint has 105 existing warnings
and zero errors.

The [native fixture](../apps/mobile/scripts/lucid-preview/README.md) loads the
production editor, composers and navigation with synthetic API and notification
boundaries. Its native checks and visual evidence are recorded there. These checks
do not establish delivery through APNs/FCM or acceptance on physical devices.

Apply migrations `0076_lucid_followups` and `0077_explicit_reply_links`
after the invocation/routing migrations, deploy the matching API/worker, and ship
the matching mobile client. Existing invocation-capable clients do not have the
private editor and may show an outdated completed-reply action; coordinate the
rollout rather than treating them as compatible follow-up clients. The daemon
prompt change points general discussion answers to the private controls but does
not grant general discussion sessions scheduling tools.

No hosted migrations, release, daemon restart or deployment was performed for
this implementation. The [integration checkpoint](lucid-invocations.md#current-integration-checkpoint-24-october-2026)
records the passing migration audit and coordinated API/worker rollout sequence.
Current iOS and Android release binaries still need physical delivery and
exact-source opening acceptance before production sending is enabled.

## Physical iPhone delivery, 24 October

The final check passed at approximately 21:05 IST against source at `f1dc262f`.
The real reminder outbox sent a synthetic private follow-up through Expo after
Lucidity Dev was terminated on the paired iPhone 14 Pro. Tapping the notification
cold-launched the app, and the production opening hook selected the exact
conversation and message. The source message appeared in the production chat
screen with its blue highlight, confirmed on the phone. The installed development
app was `com.lucidity.app.dev`, version 0.10.3 (2140); the separate release app
was left unchanged.

This check used real API handlers, disposable PostgreSQL on port 54429,
temporary API/Metro ports 4240/4241, synthetic accounts and an explicitly
registered test device. Native notification registration, Expo delivery, the
production notification-opening hook and production chat component ran together.
Authentication and router wiring were fixture adapters. No real task, message or
production push setting was changed. This does not establish signed release or
Android acceptance.

Earlier attempts confirmed delivery but could not complete the opening check:
the first did not retain the fixture bundler address across a cold launch; a
later route-recording fixture showed a blank page. The final fixture retained its
bundler address temporarily and rendered the actual chat component. Its native
retained notification response and chosen route matched the seeded follow-up,
conversation and message IDs, with no render error recorded.

The final evidence is retained locally in
`.context/lucid-followup-phone/real-chat-result.json` and
`/private/tmp/lucid-integration-phone-real-chat-api.log`; registration tokens are
not logged. The resumable fixture remains outside tracked source in
`.context/lucid-followup-phone/preview-sources/`.

Cleanup removed the synthetic device registration and stopped the temporary
API, Metro and disposable PostgreSQL. The original development bundler setting
`mac-mini.local:8090` was restored in the stopped app's preferences and read back;
all other preferences were unchanged. The copied preview sources were removed
from the working tree. No production sending was enabled.
