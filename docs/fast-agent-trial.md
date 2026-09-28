# Fast-to-agent trial

## What we are trying

For the first three days of actual use, remove the need to choose a model before speaking. An ordinary tap starts Fast mode for a new interaction. The phone handles familiar commands locally; uncertain parsing still goes to Jev. When Jev explicitly selects `lucid`, the computer agent receives the remaining request automatically. The pill says “Continuing with Codex…” or “Continuing with Claude…”, uses the existing conversation, and provides Stop.

Clarifications stay in Fast mode. An unclear classification or a failed action still offers a manual transfer; it does not silently retry a possibly completed mutation. This first trial measures explicit reasoning handoffs before expanding the routing rule.

Replies after a transfer stay with that agent while the pill is open. For example, “make the second one shorter” continues the plan the agent just wrote. Closing the pill ends that button interaction, so the next ordinary tap starts Fast again. The transcript and computer conversation are retained. Long-pressing the navigation button opens Chat directly.

## Enable and undo

In Voice settings, enable **Automatic handoff trial**. Development builds default to on; release builds default to off. The choice is saved on that device. Turning it off keeps the saved mode preference and requires an explicit transfer to Chat. The extra Chat icon beside Fast mode is removed in both settings; long-press the navigation button for direct Chat. There is no automatic expiry or account-wide rollout.

The trial uses the conversation's current agent, otherwise the computer's Chat default. If that provider is unavailable and the other is ready, the next send uses the available provider without replaying an older failed request. A disconnected or unpaired computer leaves the request in the pill with an availability explanation; Retry becomes available when it can send. Closing the pill discards that unsent retry. Agent errors and incomplete replies retain the existing explicit option to continue with the other provider.

## What travels with a handoff

The request includes the original words, remaining clauses, completed Fast actions and their task/project IDs, the current screen, and open task/project context. Completed actions are marked as already performed. Only the remaining request is displayed as the new Chat message. The extra context survives transcript persistence, retries, and provider switches. The agent can use its existing computer and MCP tools and ask for clarification when a target is ambiguous.

Each automatic transfer claims its source event before dispatch so React effect replay cannot submit it twice. The pill follows the returned request ID, including queued work, rather than showing an older reply. Stop waits for the dispatch receipt, removes queued work, or stops that exact running request.

## Diagnostics and the next day's changes

Use the existing **Fast mode review** builtin. The live setup inspected on 27 September 2026 had the old six-hour agent job disabled and the builtin enabled on a two-hour schedule. Do not create a second reviewer. The updated builtin also reviews a small nonempty sample once its oldest pending update is 24 hours old, so low-volume use still gets feedback within the following scheduled checks.

The command log records:

| Signal | Record |
| --- | --- |
| Automatic/manual transfer | Chat rule `handoff:auto:v1` or `handoff:manual:v1` |
| Original Fast instruction | Shared `turnId`; Chat `replyTo` names the Fast event |
| Provider | `target.kind = agent`, provider in `target.id` |
| Follow-up or provider retry | `chat:followup:v1` or `chat:retry:v1`, linked to the previous Chat event |
| Dispatch and result | `sent`, `answered`, `failed`, `incomplete`, `cancelled`, or `blocked` |
| Time to agent result | Handoff `ms` from the original Fast request, capped at 24 hours |
| Late completion | API `updated_since` includes results updated after the review cursor |

The summary counts handoff attempts, agent replies received, and median time to a reply. A received reply is not verified task completion. The reviewer examines the words and linked context for unnecessary transfers, missed context, duplicate actions, repeated instructions, blocked computers and unsuccessful replies. It proposes one or two concrete changes when evidence is small, reusing existing issue keys instead of filing duplicates. Undo is evidence to examine, not proof of a wrong target. Reopening a task sheet must never be “fixed” by changing task status.

Review each day's sample with `pnpm fastmode:log --since 1d` or `get_command_events`, then read the builtin run and its proposed Lucidity tasks. Keep the trial if familiar actions remain quick and handoffs avoid repeating or rephrasing requests. Turn it off immediately for duplicate mutations or incorrect targets; use the recorded sentence and IDs for the fix. Tune unnecessary transfers and slow replies with the next day's evidence. Three days is an observation window, not a statistical success threshold.

Logging uses the existing `smart_capture` grant and records instruction text as before. Delivery is best effort and stays off the interaction path. POST and PATCH for each event are serialized so a quick result cannot arrive before its row exists. The mobile receipt map survives closing the pill, but not force-quitting the app; a result recovered after a full relaunch can leave its diagnostic row at `sent`. The transcript's own recovery remains separate. Do not count those rows as confirmed task failures.

## Rollout and checks

Deploy the API/shared event contract first, then update the daemon reviewer, then install or update the mobile build and opt in. No database migration or scheduler change is needed. Until those components are updated, this branch does not change the installed phone app or the running review.

Before a wider rollout, try these on the paired phone:

1. A local command such as “open projects” should finish locally.
2. A reasoning request should show the agent notice and produce one computer request. Reply about its answer and verify continuity.
3. A multi-step request should transfer only its remaining work and include IDs for what Fast already completed.
4. An ambiguous target should ask for clarification. An execution error should retain the manual transfer option.
5. Stop during dispatch, queueing, and a running reply; verify that the intended request is stopped.
6. Disconnect the computer, try a handoff, reconnect, and use Retry. No request should run twice.
7. Close and tap again for Fast, long-press for direct Chat, then disable the trial and verify explicit handoff and long-press Chat access.
8. Let one agent reply finish after a review and confirm the next review includes its updated result.

Automated checks cover routing, effect replay, event write ordering, linked diagnostics, late review results, provider context, transcript behavior and room-client transport. The local iOS simulator checks navigation and settings. A real paired-computer handoff still needs the paired-device checks above; the simulator account used for this change has no paired computer.

## Paired-device rollout checkpoint (27 September, 03:39 IST)

I rebuilt the daemon from latest main `84d09d33`, which includes merged #395, and installed it privately at `~/.lucidity/integrations/handoff-84d09d33/`. Launchd and the local `lucidity` shortcut now use that package. The previous launchers, configuration, computer identity and jobs are backed up privately under `~/.lucidity/backups/handoff-84d09d33-20260927/`. Configuration and computer identity are byte-for-byte unchanged; all ten jobs retain their enabled states and schedules. I retained the existing speech helper after confirming its source and pinned dependency match. The new process is healthy and connected to the hosted room. The installed reviewer and shared event contract match the rebuilt files.

The production API is live on the same main commit. Authenticated diagnostics reads succeed: an ordinary query returns an existing event, while a future `updated_since` filter returns none. The daemon reviewer/socket tests pass 57 checks; mobile handoff/routing/event-recorder tests pass 13. No scheduler change or second reviewer was added.

Lucidity Dev on the paired iPhone loaded a fresh JavaScript bundle from this main checkout on Metro 8098, using the hosted API and the existing compatible native development build. Clerk reports the account signed in. #395 has no iOS native changes, so no native rebuild or new TestFlight release was needed. The usual Metro 8090 is untouched. This workspace's gitignored `.env.local` selects the hosted REST API; the daemon also keeps the hosted room.

The iPhone locked before I could inspect its saved trial setting or perform a live handoff, follow-up and Stop. An unlock request is pending. No new diagnostic events were created during setup, and I have not claimed the physical flow passed. Development's default does not prove the saved toggle is on; release defaults remain off. After unlock, I will verify the setting, use a harmless comparison prompt, ask for a shorter follow-up, stop a third request, and correlate the recorded `handoff:auto:v1`, `chat:followup:v1` and cancellation with the daemon request IDs. Metro 8098 remains running for that check.

At 11:28 IST, the verified public npm 0.6.0 package replaced the private candidate as the running daemon. Launchd and the CLI now use the global npm installation; configuration, computer identity and all ten jobs are preserved. The [release receipt](mobile-release-2026-09-27.md) records the archive, registry verification and rollback backup. I restarted Metro 8098 and relaunched Lucidity Dev during a brief unlock, but the phone locked again before the live checks. The saved trial toggle and physical acceptance remain pending.

## Physical iPhone acceptance, 28 September, 23:12–23:19 IST

The requested saved-toggle, automatic handoff, follow-up, Stop and diagnostic checks passed in Lucidity Dev on the paired iPhone, using the real app's type-instead and button handlers through the device debugger. This exercised the live phone, hosted relay and public daemon. Microphone transcription itself was not part of this run. REST and command-event persistence used the local task snapshot on port 3001; the room used `api.lucidity.my` and daemon 0.7.0.

The first Quick actions request produced one `handoff:auto:v1` event and the “Continuing with Claude…” notice. Claude's provider transcript reports its weekly limit, resetting at 03:30 Asia/Calcutta; the app currently obscures that with “could not complete the turn (success)”. The explicit Continue with Codex action answered the comparison. “Make the second option one short sentence” retained that context and recorded `chat:followup:v1` as answered. Stop cancelled request `01a0e91e-e8a5-7013-a99e-38eddfcab713`; the daemon's ledger confirms queued → running → cancelled, and its linked command event records cancelled.

Closing the pill reset it to Quick actions. A new comparison then automatically handed off to the conversation's selected Codex provider and completed: event `01a0e91f-9d6b-7748-b492-5989148ef28b`, linked to Fast event `01a0e91f-9d5c-7f5d-9562-5d6a23fc3df2` with shared turn `01a0e91f-91c2-7c5b-8f35-cd1801f8b1a0`. The local database contains all seven linked Fast/Chat events with their terminal outcomes. Sanitized evidence is `.context/handoff-phone-result-20260928.json`; there was no live task mutation.

I turned the trial off, relaunched the app and observed the hydrated setting remained off, then re-enabled it and repeated the relaunch/readback. It is left on, with the normal Metro 8098/local API connection restored and the microphone closed. Release builds still default off. Successful Claude replies need its allowance to reset; broader offline/queue recovery scenarios and the three-day usage review remain separate from these requested acceptance checks.
