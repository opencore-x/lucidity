# Coding progress and long sessions

Decision record: Lucidity task **#547**, `01a18699-04ed-7fbf-8e44-a4bdbbc61d95`, 29 October 2026. The task comments preserve the user's decisions and later changes. Add a dated comment when changing the timing, wording, buttons or termination policy; keep the earlier rationale.

## Why this changed

The reported Code turn stopped at exactly 60 minutes despite tool activity (request `01a1864d-e808-756e-a861-4fbc4bb56b94`, 11:46:55–12:46:55 IST). Coding work can last days. Elapsed time and a quiet provider stream are insufficient evidence to terminate or replay work.

Coding turns and their permission requests now have no elapsed or inactivity deadline. Runtime `timeoutMs: null` explicitly disables the execution deadline; other callers retain their default or explicit deadline. Explicit Stop, provider termination and application shutdown still end a run. This does not promise survival across a killed process, operating system shutdown or provider failure.

## Current decisions

| Concern | Behavior | Change location |
| --- | --- | --- |
| Quiet period | One automatic check after 15 minutes without provider events; new activity starts a new quiet episode | `apps/daemon/src/coding/progress.ts` |
| AI assessment | Isolated, tool-free request with bounded recent narration and tool names. No workspace or resumed conversation. Its own 30-second timeout cannot cancel the coding turn | Same file |
| Confidence | Recent activity means Working; actual pending permission means Needs your input. Silence, assessment failure and ambiguous evidence remain uncertain | Same file |
| Manual check | Coalesces pending checks; at most one AI assessment per minute | Same file |
| Labels and actions | Checking progress, Working, Needs your input, Progress uncertain. Check again and Stop…; Stop requires Keep running / Stop confirmation | `apps/mobile/components/code/progressNoticeState.ts` and platform `ProgressNotice` components |
| History | One status property on the affected reply, updated through sequenced events. Never appended to agent prose, copied as prose or sent as an instruction | Mobile `roomClient`, `workerHistory`, `useLucidAsk`, `useWorktrees` |
| Terminal history | Last progress check, with no action buttons, after a confirmed terminal outcome | Platform chat surfaces and `ProgressNotice` components |
| Push | Newly actionable uncertain/permission episodes only; generic lock-screen content without code or AI text. Freshness and duplicate checks; existing registered notification devices | API `codingProgressAlerts`, `codingProgressPush` |
| Notification tap | Validates the signed-in account and computer, then opens the repository/worktree. Unavailable or archived worktrees show an explanation. An active foreground view of that conversation suppresses the banner | Mobile `codingProgressNotification`, `useReminderLifecycle`, Code screen |

An AI explanation is advisory. The observer has no reference to the coding turn's abort controller and cannot cancel, restart or replay it. New activity or a terminal result discards an outdated investigation. A transport disconnect is not evidence that the coding work ended.

Push is best effort using Expo and existing device registration/notification permission. In-chat history remains the durable record if push delivery fails. No additional notification-permission prompt is introduced. Live device delivery still needs verification with the released API and app.

## Verification and preview

Runtime tests simulate 30 days without a deadline, including steering and explicit Stop. Coding tests cover quiet periods before the first event and between events on fresh and resumed runs. Observer tests cover assessment failures, bounded waits, stale results, pending approvals and alert deduplication. Room tests cover authenticated notification origins and account isolation. Mobile tests cover replay, malformed/duplicate progress frames, notification targets and existing reminder behavior.

The isolated native fixture at `apps/mobile/scripts/coding-progress-preview` renders the real chat surface with synthetic activity and mocked controls. Run from `apps/mobile`:

```sh
LUCIDITY_PORT=4420 node scripts/coding-progress-preview/metro.config.cjs
```

The fixture font endpoint uses port 4421. Launch the development simulator app with `-RCT_jsLocation localhost:4421`. No live room is connected. The preview menu offers each state and Appearance. Check again changes the synthetic notice to Working. Keep running preserves it; confirmed Stop changes only that synthetic turn to terminal history.

Verified on iOS 26.5: light/dark appearance, accessibility-large text, 44-point action labels, recheck, cancelled confirmation, confirmed Stop and the four status states. Android has a native component twin and type/static checks; device rendering and physical push delivery are release checks, not claimed by the simulator fixture.


A real Claude subscription check on 29 October exercised the production `CodingProgressChecks` service and pinned Claude Agent SDK with synthetic activity. The isolated, tool-free request accepted the draft-7 schema and returned a valid assessment within its 30-second bound. It described a build with no recorded end as ambiguous and left the coding status uncertain. The check asserted that an AI assessment was present, so the unavailable-provider fallback could not count as success. The script is retained in gitignored `.context/coding-progress/live-assessment.mjs`; it did not resume or access a user's coding conversation.
