# Fast-to-agent trial

## What we are trying

For the first three days of actual use, remove the need to choose a model before speaking. An ordinary tap starts Fast mode for a new interaction. The phone handles familiar commands locally; uncertain parsing still goes to Jev. When Jev explicitly selects `lucid`, the computer agent receives the remaining request automatically. The pill says “Continuing with Codex…” or “Continuing with Claude…”, uses the existing conversation, and provides Stop.

Clarifications stay in Fast mode. An unclear classification or a failed action still offers a manual transfer; it does not silently retry a possibly completed mutation. This first trial measures explicit reasoning handoffs before expanding the routing rule.

Replies after a transfer stay with that agent while the pill is open. For example, “make the second one shorter” continues the plan the agent just wrote. Closing the pill ends that button interaction, so the next ordinary tap starts Fast again. The transcript and computer conversation are retained. Long-pressing the navigation button opens Chat directly.

## Enable and undo

In Voice settings, enable **Automatic handoff trial**. Development builds default to on; release builds default to off. The choice is saved on that device. Turning it off restores the previous manual mode selector and its saved preference. There is no automatic expiry or account-wide rollout.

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
7. Close and tap again for Fast, long-press for direct Chat, then disable the trial and verify manual selection.
8. Let one agent reply finish after a review and confirm the next review includes its updated result.

Automated checks cover routing, effect replay, event write ordering, linked diagnostics, late review results, provider context, transcript behavior and room-client transport. The local iOS simulator checks navigation and settings. A real paired-computer handoff still needs the paired-device checks above; the simulator account used for this change has no paired computer.
