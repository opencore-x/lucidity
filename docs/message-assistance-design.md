# Personal message assistance (LUCI-519)

Design proposal, 24 October 2026. This document adds no runtime behavior and does
not mark the proposal or its thresholds as owner-approved. It follows explicit
[discussion requests](lucid-invocations.md) and [contextual follow-ups](contextual-followups.md).
Lucidity is the app; Lucid acts for a person; Jev remains an internal component.

## Actor, context and destination

| Entry point | Whose access and context | Destination and authority |
| --- | --- | --- |
| Explicit `@lucid` in a shared discussion | Invoker; current source-local context as in LUCI-259 | Shared, attributed answer. No personal memory, unrelated conversation or private task context. |
| Review my commitments | Signed-in owner; only their own human-authored messages in the selected conversation/window | Private suggestions. Creating a task or reminder requires an explicit reviewed action. |
| Ask about earlier decisions | Invoker; permission-checked messages in the selected conversation | Private answer by default, with exact-source evidence. Sharing requires a separate reviewed send. |
| Ongoing help in a selected conversation | Owner's current access plus participant processing grants described below | Owner's private attention items. Consent to processing does not share anyone's private results. |

Private suggestions say **Only you**. Shared output retains **Ankit via Lucid**
attribution. A private answer cannot be silently copied into a shared response.
The reader can always open the exact supporting source. Deleted, edited or newly
inaccessible sources invalidate the derived suggestion before display or action.

Do not infer another person's private task state, calendar or intentions. A
conversation participant's “I'll send it Friday” is evidence of their words, not
permission to create a task on their account or to claim a binding deadline.

## First slice

Start with an on-demand **Review my commitments** action for one selected DM.
The review covers the owner's human-authored messages from the last seven days,
capped at 50 messages, and produces at most three private suggestions. It runs
only when requested; there is no scan on receipt, app launch or account connection.
Messages by other participants and agent-generated messages are excluded from
this first slice. It can miss context or completion, so every suggestion says
**Possible commitment** and explains that limited review window.

Example, using synthetic content:

> Possible commitment · Only you
>
> Send the drawings · Friday, date needs confirmation
>
> You wrote “I will send the drawings Friday” to Himanshu.
>
> [View message] [Create my task] [Remind me] [Dismiss]

**Create my task** opens an editable preview with the proposed title, owner,
source and any uncertain date. The person confirms an exact date/time/timezone
where needed. It creates only their own task, with a command ID for retries.
**Remind me** opens the LUCI-518 editor; it does not schedule immediately from
the suggestion. Neither action posts to the conversation. Cancelling a preview
does nothing. Duplicate review runs do not create duplicate suggestions or tasks.

Feedback is **Useful**, **Not a commitment**, **Already handled**, or **Wrong
details**. Dismissal is immediate and undoable. A dismissed source/revision is
not suggested again unless the person explicitly chooses to review dismissed
items; rewording a model answer must not bypass dismissal.

## Attention alongside Activity

Keep Activity's existing event history and unread semantics. Add **For you** as
a sibling destination from Activity, headed **Lucid · Private suggestions**.
Do not turn an inference into an unread human-message badge. The first slice
contains only reviewed commitment suggestions and a link to saved follow-ups.
It has no push notifications or red badges. Empty copy is **No suggestions from
your last review**, not a claim that every conversation is settled.

Rows show a short proposed action, why it was suggested, source person/date,
review age and the exact source link. They support dismiss/undo, correction and
the reviewed create/remind actions. Loading, offline, unavailable-source and
stale-review states keep their meaning separate. At large text sizes, put the
reason, source and actions on separate lines with native 44–48 point targets.

Later, after separate validation, the same destination can group **Waiting for
you**, **Coming up** and **Decisions to review**. These are proposals to the owner,
not statements of another person's obligation. A new unrelated message does not
clear an unanswered question; confirmed resolution and dismissal remain explicit.
The existing Deck attention cards stay intact. A future Deck entry should link to
these same server-owned items instead of maintaining a second suggestion store.

## Consent for ongoing assistance

Ongoing assistance is off by default and enabled per owner and conversation.
Proposed v1 conversation-wide processing requires an explicit grant from every
current participant before including their messages. One person's toggle cannot
grant access on behalf of the other participant. Declining leaves ordinary chat
and explicit invocation behavior available and creates no repeated prompts.

The owner sees the selected conversation, exact processing window, enabled
purposes, execution location, provider disclosure, retention and notification
choice before enabling. Participants can inspect who has enabled assistance and
revoke their processing grant. Any invitation to consent is a deliberate user
action; do not send it as a side effect of opening the settings screen.

Separate **Review my messages** from **Use conversation messages** and separate
both from **Allow hosted processing**. A paired computer does not imply local
inference: the chosen provider can still receive context. Repository-routing
consent is not message-assistance consent. No retained transcript or embeddings
may be sent to a newly selected provider under an old provider disclosure.

For the first on-demand slice, the owner explicitly authorizes processing their
selected own-message window. Broader private decision retrieval and ongoing
analysis remain unavailable until participant grants cover the content. No
background reading of all messages is introduced by this proposal.

**Pause** immediately prevents new work and cancels queued work, retaining the
owner's existing suggestions for review. **Turn off and delete suggestions**
also removes derived content and invalidates the grant. Explicitly created tasks
and reminders remain independent user work; the disable screen lists them and
offers their existing cancel/delete controls rather than silently deleting them.
Consent revocation by any participant, a block, loss of access, or membership
change invalidates conversation-derived work and hides its content immediately.

## Retention and revocation mechanics

Proposed persistence is separate from shared notifications and invocation replies:

- A versioned processing grant records owner, conversation, participant grants,
  purposes, provider/disclosure version, retention choice and a monotonically
  increasing consent generation.
- A private suggestion records owner, source IDs and hashes, the consent
  generation, type, bounded summary, uncertain fields, lifecycle state, expiry
  and any owner-confirmed task/reminder link. Use an owner/source/type/revision
  uniqueness key; model wording is not identity.
- A command ID and revision protect accept/dismiss/undo operations. A durable
  work item records only identities, bounds and generation before execution.
  Source text is fetched after authorization and remains transient in memory.

Check access and the consent generation before retrieval, before the provider
call, before persisting a result and before display/action. Revocation increments
the generation in the same transaction that cancels queued work and invalidates
derived items. Abort an in-flight provider call where possible; late responses
from its old generation must be discarded. Revocation cannot recall text already
sent to a provider, and the disclosure must say so.

Suggested defaults: private suggestion text expires seven days after review;
dismissed/accepted identity-only deduplication records expire after 30 days;
disable deletes derived content immediately. Source deletion/access loss removes
derived text immediately, even before normal expiry. Keep no raw message text in
model traces, analytics or permanent job payloads. Retention controls and deletion
must cover caches and replicas as well as the primary row. Provider retention is
a separate release prerequisite to verify against the actual configured service;
do not promise zero retention without evidence. Accepted user-created artifacts
follow their existing retention, with source previews subject to fresh access.

## Evidence for earlier decisions

A later **Ask about this conversation** flow accepts an explicit question and
date range. Retrieval is confined to that conversation and current participant
grants; it cannot query private notes, other chats or Code history. Return at most
three concise claims, each with exact source links. Distinguish a proposal from
an agreement, surface conflicting or superseding messages, and say **I couldn't
find a confirmed decision** when evidence is insufficient. Never turn a nearby
mention of a measurement into an agreed specification. Ask to extend the window
when necessary instead of silently scanning all history.

For synthetic “What did we decide about the measurements?”, acceptance fixtures
must include proposed values, explicit acceptance, a later correction, an unrelated
measurement, deleted evidence and access revoked mid-request. A private result
offers **Review a reply** before an ordinary user-confirmed shared send. It grants
no send tool to the analysis worker.

## Usefulness and noise gate

These are proposed go/no-go criteria, not measured results:

| Measure | Initial acceptance target |
| --- | --- |
| Isolation | Zero unauthorized reads, private-result exposure or cross-user writes in adversarial fixtures. Any violation blocks rollout. |
| Grounding | Every displayed suggestion and decision claim has a valid exact source; every inaccessible source loses its derived content. |
| Precision | At least 80% of 100 held-out candidate examples are judged useful commitments by a human reviewer; report the denominator and error categories. |
| Duplication | Zero repeated visible suggestions for the same dismissed source/revision across reruns and reconnects. |
| Noise | At most three suggestions per requested review; zero unsolicited sends, background scans or push alerts in the first slice. |
| Pilot value | In a voluntary seven-day pilot, at least 60% of rated suggestions are useful and at most 20% are rated “Not a commitment.” Report missing ratings and small sample sizes. |

Review precision before optimizing recall. Low volume is acceptable; a false
obligation costs trust. Record counts and user-selected feedback without copying
message text into analytics. Pilot metrics require separate opt-in. No claim of
model improvement follows from a dismissal alone.

Later notification experiments start at zero by default, with a separate explicit
opt-in for a bounded daily digest. Reuse existing device delivery and timezone
handling, quiet hours and source checks. Do not add one push per inferred item.

## Relationship to existing code and LUCI-362

Reuse access/source checks in `apps/api/src/lib/lucidInvocations.ts`, private
follow-up semantics in `lucidFollowups.ts`, and the exact-source mobile navigation.
Activity currently lives in `apps/mobile/app/notifications.tsx` and its API feed;
the existing Deck boards use `hooks/useAttention.ts` and `stores/attentionStore.ts`.
Those boards expire after 24 hours and are not a durable suggestion inbox. Their
name alone is not permission to replace or expand their input sources.

The current LUCI-362 ticket, read from the task service on 24 October, preserves an
agreed broker model with two linked private threads. Its directional trust and
personal-information disclosure questions remain deferred; it also contains an
older unresolved separate-identity proposal. LUCI-519 implements none of that
broker model. This design keeps one shared human conversation, a private
owner-scoped assistance record, and no recipient-account executor or relationship
trust tier. It does not reinterpret the older ticket as a courier model or rename
its broker. Any future broker work must reconcile the naming conflict and its
two-thread authority model explicitly before implementation.

Before implementation: review this proposal's consent/retention choices, validate
the held-out synthetic cases, then build only the on-demand own-commitment slice
behind an off-by-default capability. The first implementation does not depend on
approving ongoing analysis, decision retrieval, broker mediation or notifications.
