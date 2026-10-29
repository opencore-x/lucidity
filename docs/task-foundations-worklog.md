# Task foundations work log

Started 26 September 2026. This is the durable handoff for the long-running
`lucidity-reminders-calendar` workspace. Keep it current at implementation
checkpoints; verify live Lucidity tasks before changing their status.

Latest rollout, 28 September: the foundations, recurrence, Quick actions, Firebase and daily-planning work is merged with focused commits preserved. Mobile 0.6.1 is published to both beta platforms, and daemon 0.7.0 is public on npm and running on the Mac. Dashboard is restored as the landing page; Today opens planning, with a footer link to the old due-date list. The API includes planning migrations and diagnostics. See [the current release receipt](mobile-release-2026-09-28.md) before repeating any build, upload or migration.

The GitHub organization remains **opencore-x**. The preferred replacement names are unavailable; renaming is not pending work.

Current status of the three follow-ups:

- CI/deploy savings: implemented and rebase-merged in Lucidity [#413](https://github.com/opencore-x/lucidity/pull/413), Jaquar [#214](https://github.com/neucleosoft/jaquar/pull/214) and Invoicing [#374](https://github.com/neucleosoft/neu-invoicing-pro/pull/374). General Lucidity CI is re-enabled; full local gates pass. GitHub still refuses hosted jobs because of account billing/spending settings. The self-hosted runner remains deferred until the SSD upgrade. Details are in [the CI work log](ci-cost-worklog-2026-09-28.md).
- Automatic handoff: saved toggle across relaunch, automatic Codex handoff, linked follow-up, running-request Stop and recorded diagnostics passed on the paired iPhone through the real type-instead UI handlers. Claude hit its weekly limit; explicit Codex recovery worked. The trial is left on, release defaults stay off, and the three-day observation/microphone check remain. See [physical acceptance](fast-agent-trial.md).
- Closed-app reminders: Lucidity Dev passed fully swiped-away iPhone delivery and exact-occurrence opening on 28 September at 22:52 IST (receipt below). Release-app and physical Android delivery remain unverified. Production server reminder sending stays disabled.

## Owner's order and scope

1. Move iOS task comments below task settings, following the recently redesigned
   Android sheet. Preserve native controls and existing editing behavior.
2. Diagnose AI comment icons end to end. Distinguish person, provider/model, and
   hosting application. Only add a Conductor mark if recorded attribution justifies
   it; do not infer the model from the host or relabel historical unknown comments.
3. Add concise task activity, especially for shared projects: who changed title,
   description, due date, reminder, and other meaningful task properties. Use
   GitHub/Linear as references; keep the first UI simple.
4. Resolve deletion, restoration, and old identifier behavior using the existing
   architecture discussions. Never reuse project task numbers.
5. Return to the accepted recurring-task architecture in
   [recurring-tasks.md](recurring-tasks.md): stable task identity, individual dated
   occurrences and history, reminder rules, and fixed-date birthdays that continue
   even when the prior occurrence was not completed.

Calendar UI and integrations remain deferred. The earlier missing birthday task
investigation remains deferred. Do not complete or delete the owner's birthday
task to test recurrence.

The owner requested frequent commits and permits multiple PRs to organize the
work. Do not rename this workspace's branch. Use isolated test data; deployment,
production migrations, and TestFlight publication are separate from local work.

## Existing work

- `0a1f9885`: opening the lightning bubble starts voice capture automatically.
  Focused voice tests and mobile typechecking passed; no TestFlight publication.
- `fcd55121`: recurring-task architecture proposal, accepted by the owner as the
  direction. Planning comments are on #23 and #460; implementation is next after
  the task foundations above.

## Initial findings

- iOS `GlobalTaskSheet.tsx` renders comments before subtasks and settings. Android
  already places comments below its property group.
- Provider logos already exist on both platforms. `agentProvider` is optional;
  unknown historical agents deliberately receive neutral sparkles. Legacy
  `source: claude` was used by every AI client, including Codex.
- Repository MCP code accepts `agent_provider` and recognizes some provider-specific
  client names. This session's exposed tool schema does not include that field.
  Check the installed MCP/API path before blaming Conductor or adding a host logo.
- #217 is the existing activity-history/typed-links discussion. Its solo-app
  assumptions are superseded by today's explicit shared-project requirements.
  Typed links are separate from the requested activity implementation.
- #148 is the deletion discussion; #402 covers old identifiers after transfers.
  Current code uses an atomic per-project counter and records previous identifiers.
  The June MAX+1/concurrency diagnosis is historical, not current behavior.

## Checkpoints

| Work | Status | Evidence / next step |
| --- | --- | --- |
| iOS comments placement | Implemented locally | Comments follow scheduling, before the Delete footer. Mobile typecheck passes; full lint has 0 errors (99 existing warnings). Native iOS visual check passed; comments and activity follow settings. |
| AI attribution | Implemented locally | Optional provider/model/host metadata survives MCP → API → mobile. Historical unknowns say AI. 17 MCP tests, 10 API attribution tests (4 real-DB), and 4 mobile attribution tests pass; API/mobile typechecks pass. Migration 0049 and coordinated API/MCP/mobile release remain necessary. |
| Task activity | Backend and mobile implemented | Migration 0050 records actual row transitions transactionally. Authenticated actor context covers task CRUD, inherited field changes, capture, accepted proposals, procurement, milestone changes and member reassignment. Paginated read API and MCP history tool added. All 288 API tests pass against isolated PostgreSQL, including concurrency, rollback, access control and pagination. Both native sheets now merge comments and paginated changes below task properties. Read-only history and owner-only comment deletion are enforced in the UI. Mobile suite passes (337 tests before 4 new activity tests); timeline/cache tests and typecheck pass. Native iOS and Android visual checks passed with synthetic fixtures; see the checkpoint below. |
| Deletion and identifiers | Implemented locally | 30-day Trash, restore, retention worker, native recovery screens and MCP tools implemented. All 293 API, 343 mobile, 18 MCP and 27 command tests pass; API/mobile types and full mobile lint pass (99 existing warnings). Namespace-aware identifier reservations and atomic subtree transfers implemented in migration 0052; API suite now passes 297 tests. Native Trash delete/restore checks passed on both platforms. |
| Recurring occurrences/reminders | Implemented locally; physical delivery blocked | Stable dated occurrences, explicit completion/Undo, MCP/web compatibility, native history and reminder rules, device registration and server outbox are committed. iOS and Android recurrence controls passed synthetic checks. The real iPhone send failed with `InvalidCredentials`; EAS has no credentials for `com.lucidity.app.dev`. Sending is disabled by default. |

## Live task references

Lucidity project: `019c3705-bee7-7d39-aed8-18bfd0344ae1`.

- #23 recurring completion: `019c3dee-cc28-79f9-99ec-897f0f28abc2`
- #24 recurring subtask dates: `019c3dee-e0aa-777b-a7b0-01ad70acd408`
- #148 deletion architecture: `019c7625-2f51-7f46-be4a-bc9b9f62eec4`
- #217 task links/activity: `019e9eb4-d254-7d66-bb70-294cc6455d28`
- #402 old identifier lookup: `019fdbef-c54c-7366-8512-8935948e08a4`
- #460 notification gaps: `01a0d7c2-eee0-7de6-acd9-26308daa83ef`

Activity implementation notes: events are separate from editable comments. One
save produces one event with its meaningful changed fields; no-op saves, ordering,
timer ticks and review stamps are omitted. A PostgreSQL trigger guarantees the
event and mutation commit together. `withTaskActor` uses a transactional Neon HTTP
batch in production and a PostgreSQL transaction locally, with transaction-local
actor metadata. Unknown direct database writers are labelled unknown, not guessed
to be the task creator. No historical changes are fabricated. Hard deletion still
cascades history until the following deletion phase replaces it with Trash.

## Research references

- [GitHub deletion](https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/deleting-an-issue):
  administrators can permanently delete issues; this is not indefinite content
  preservation. Admins can see who deleted an issue and when.
- [Linear deletion](https://linear.app/docs/delete-archive-issues): deleted issues
  are recoverable for 30 days, then permanently removed.
- [Linear activity](https://linear.app/docs/assigning-issues): assignment and
  delegation history records changes and their actors.

Do not treat proposed behavior or passing local tests as shipped functionality.

## Local validation environment

An isolated PostgreSQL 16 instance is running from `.context/task-foundations-pg`
on `127.0.0.1:55349`, database `lucidity_task_foundations`. It contains only test
fixtures. API test command prefix:

```sh
TEST_DATABASE_URL=postgresql://localhost:55349/lucidity_task_foundations pnpm --filter @lucidity/api exec tsx --test --test-concurrency=1 --test-force-exit
```

Do not run these reset-based tests against the development or production database.
Stop the isolated instance at the end with:

```sh
/opt/homebrew/opt/postgresql@16/bin/pg_ctl -D .context/task-foundations-pg stop
```

The current Conductor session still exposes the old MCP tool schema. Its configured
executable in `~/.codex/config.toml` points into
`~/.lucidity/previews/automations-5ff504a/`. Update the installed integration as part
of rollout, then reconnect the client. New local source cannot change an already
connected tool schema. No Conductor artwork was added: this was missing provider
metadata from the old integration, not a missing host-logo lookup.

Mobile preview now resolves the actual platform sheet and includes synthetic model/host attribution and grouped activity. The newly created iOS simulator was removed after the shared machine ran out of disk space; no other workspace files or simulators were removed. Android device is also in use by another workspace. Finish native visual checks when resources are available.

Historical September implementation assumption (superseded by the approval below on 29 October 2026): 30-day Trash, then content removal with a minimal deletion record and permanently reserved numbers. The owner was offered a retention choice asynchronously; no answer yet. This assumption applies to local implementation, not authorization to purge production content.

## Trash implementation checkpoint

Migration 0051 adds 30-day Trash, batched subtree deletion/restoration, lifecycle
activity, and content retention cleanup. Numbers remain monotonic. Restoring a
parent restores only the same deletion batch, preserving earlier independent
subtask deletions. Normal task APIs/search/public surfaces exclude Trash; restore
and Trash listing require write access and retain private-request boundaries.
A bounded hourly worker removes expired task content and leaves only a minimal
identity/deletion record. Entire-project deletion remains its existing explicit
owner-only permanent operation; project Trash is outside this change.

The mobile Settings → Trash screen has native iOS and Android implementations.
Undo now persists deletion immediately and waits for that write before restoring
through the server, instead of relying on a local four-second delete timer. MCP
adds list_task_trash and restore_task. API suite passed all 292 tests; an additional
milestone/trashed-parent regression test also passes. Final mobile checks and the
new lifecycle UI visual verification remain in progress.

Disk space was exhausted twice during other workspace builds. The owner replied
“I’ll free disk space.” Continue small code/tests; do not clear other workspaces'
files or build caches. No production migrations or retention sweeps have run.

Trash final checks: 293 API tests (all real-DB suites enabled), 343 mobile tests, 18 MCP tests and 27 focused command tests pass. Mobile and API typechecks pass; full mobile lint has zero errors and the same 99 baseline warnings. Native screenshots remain pending.

## Transfer and identifier checkpoint

Migration 0052 records project UUID + task number → stable task UUID, retaining reservations after purging. Project moves allocate numbers for every active descendant and preserve aliases and activity in the same transaction. A separately trashed child stays in the original project and detaches from a moved parent on restore. Existing old-ID redirects were already present; this change fixes namespace ambiguity and subtree numbering rather than adding that endpoint from scratch. Unscoped ambiguous identifiers now return 409; project_id selects the source project. Historical string-only aliases remain available unscoped but cannot be assigned a guessed source namespace.

297 API tests pass, including concurrent moves, nested descendants, old-key renames, shared duplicate keys and restoration after the parent moves. API typecheck passes. No deployed schema or client has changed.

## Native verification checkpoint

Both real platform task sheets were exercised with isolated synthetic API fixtures.
On iOS, comments/activity follow scheduling; Claude and Codex marks display;
long model/host labels now wrap above their timestamp instead of truncating.
Android retains its collapsed Activity section; grouped changes expand into
individual before/after values. Read-only Android history has no comment composer
or delete controls. Unknown provider metadata remains neutral AI.

Delete → Trash → Restore passed on both platforms, recovering the parent and
its same-batch subtasks with their existing identity and comments. Preview logs
confirm cancellation for the whole deleted subtree and rearming only future
reminders on unfinished restored tasks. Notifications were stubbed: this checks
reconciliation calls, not operating-system delivery. The real birthday was untouched.

Screenshots retained under `.context/`: `task-activity-ios-wrapped.png`,
`task-activity-ios-expanded.png`, `task-activity-android.png`,
`task-activity-android-expanded.png`, `task-activity-android-readonly.png`,
`task-trash-ios.png`, and `task-trash-android.png`. Mobile typecheck passed; full
lint still reports 0 errors and 99 baseline warnings. The reusable preview now
includes the real platform Trash screen and synthetic deletion/restoration.

One debug iOS Fast Refresh crashed inside Expo notification module registration
(`NotificationCenterManager.addDelegate`); a cold launch worked. This is not
claimed fixed or attributed to task activity. Both temporary simulators, their
companions, preview Metro, and the copied Expo APK were removed/stopped after
verification to return disk space. Other workspaces' devices and builds were
left alone. Recurrence implementation remains the next phase.

Draft review checkpoint: [PR #392](https://github.com/opencore-x/lucidity/pull/392),
head `task-foundations-review` at `f2b3055a`. The workspace branch was not renamed.
Read current task status and posted implementation/validation comments to #217,
#148 and #402; task statuses remain unchanged. Temporary-device cleanup returned
about 2 GiB; 6.9 GiB was free after cleanup.

## Recurrence backend checkpoint (27 September)

Migration 0053 introduces dated occurrences beneath stable task identities. Explicit
occurrence IDs and desired states make completion/skip/undo safe to retry; early
completion advances beyond the selected year and leaves independent subtasks alone.
A server worker maintains future fixed-date occurrences even if previous ones
remain unfinished. Month-end clamping uses the original anchor; leap-day birthdays
use 28 February in non-leap years. Rules use a fixed IANA timezone; DST gaps shift
forward and overlaps use the offset after the transition (PostgreSQL's policy).
Existing absolute reminders stay one-time, attached to the initial occurrence;
completion/Undo clears/restores the current projection without inventing a repeating
rule. Series edits cancel future pending occurrences, preserving history.

Seven focused integration tests pass; full API suite passes all 304 tests with no
skipped suites. A clean-schema rerun exposed two older issues: the command test
fixture used UTC noon instead of noon in its declared Asia/Kolkata timezone, and
the Journal acceptance function incorrectly qualified a local result variable.
The fixture and corrective migration 0054 fix those failures.

This phase is NOT ready for rollout: client completion/history/reminder-rule UI,
MCP/web compatibility and actual reminder delivery still need integration. Old
clients now receive OCCURRENCE_REQUIRED for blind recurring completion instead
of silently completing a different year. No production database was touched.

## Client and delivery checkpoint (27 September)

I read the full global and repository CLAUDE instructions and split the unpublished recurrence commit before publishing. The timezone fixture, shared contracts, occurrence lifecycle, Journal SQL correction, MCP compatibility, web compatibility, device registration, server outbox, date-only labels, mobile device lifecycle, mobile completion and native controls now have separate commits. A focused follow-up fixes local fallback recipient checks. I will preserve these commits when merging; no squash merge.

The last full API run passed 314 tests with no skipped suites. The last full mobile run passed 353 tests; the additional local-recipient regression also passes. MCP passes 18 tests. Shared date display is checked in Los Angeles, Kolkata and Auckland. API, web and mobile typechecks pass; mobile lint has 0 errors and 105 warnings. The timezone and Trash-restore recurrence regressions run against a freshly recreated isolated PostgreSQL schema. No test has changed the real birthday task.

I confirmed Lucidity Dev 0.3.0 (1580) is installed on the paired iPhone. It was locked when checked; an unlock request is pending. The physical test uses a synthetic account and this workspace's isolated database, with a temporary Metro on 8098 and API on 3109. The usual phone Metro on 8090 is untouched. The test harness lives in `.context/reminder-phone-*`; it does not connect to live task data. Simulator fixtures use 8099. Stop these temporary servers and remove only this session's simulator when finished, then restore the phone's usual 8090 launch connection.

The worktree has approximately 8.7 GiB free before recurrence simulator setup. I did not clear other workspaces' running builds or devices. The original unpublished commit and pending-work stash remain recoverable as `backup/recurrence-before-commit-split` and stash object `1786dddd9c59d28f791658a0a6b32a4024ee778d`; the pending changes were restored before continuing. Only the foundation snapshot is published in draft PR #392 so far.

Remaining acceptance: inspect recurrence controls on both native platforms, deliver a synthetic reminder with the iPhone app closed, verify its notification tap targets the dated occurrence, review each commit before opening a stacked recurrence draft PR, and post the test/review checkpoint to #23 and #460 after reading their current status. Production migrations, push enablement, installed MCP replacement and mobile release are still separate rollout work.

## Native recurrence and push checkpoint (27 September, 01:30 IST)

I exercised the annual birthday fixture on iOS and Android. Completing the 2027 occurrence advances the same APP-48 task to 2028, keeps 2027 completed in history, and Undo sends the original occurrence ID. Both sheets show the previous-day 22:00 reminder in Asia/Kolkata. Android's native time picker opens at 22:00; read-only reminder controls are disabled and occurrence mutation actions are absent. I fixed iOS action spacing in its own commit after the first visual check. Screenshots are in `.context/recurrence-ios-actions.png`, `.context/recurrence-ios-history.png`, `.context/recurrence-android-controls.png`, `.context/recurrence-android-history.png` and `.context/recurrence-android-readonly.png`.

The physical iPhone test registered successfully and scheduled a synthetic reminder for 27 September at 01:18 IST, then Lucidity Dev was swiped closed. The worker attempted delivery once at the expected time, but Expo returned `InvalidCredentials` without a ticket. No reminder was visible in Notification Centre. `eas credentials -p ios` with the development profile shows no credentials configured for `com.lucidity.app.dev`. This is a failed delivery check, not a pass obscured by Sleep Focus. I inspected the setup without changing or revoking any Apple keys. APNs configuration and a new closed-app delivery plus tap test remain required; #405 tracks the shared push setup.

I disabled and removed the synthetic device registration, including its real push token, stopped the isolated phone API and Metro, and removed the temporary mobile entry. The temporary launch used `-RCT_jsLocation 192.168.1.11:8098` for that process only; the usual Metro on 8090 and persisted connection were not modified. I did not reopen the phone after bedtime. The test result is retained without tokens in `.context/reminder-phone-result.json`. The real birthday task is unchanged.

The final full mobile run passes 354 tests with no skips. The last API run passed 314 with no skipped database suites; MCP passed 18. I inspected the new commit list and each implementation diff, and compared generated migration snapshots structurally: 0053 adds only occurrence/task/activity fields, 0054 has no schema delta, and 0055 adds reminder delivery/device fields. The migration ancestry is intact. These are local checks, not evidence of deployed push delivery.

Cleanup removed this session’s iOS simulator and its companion, Android AVD (2.5 GiB) and downloaded Expo APK (199 MiB). The preview Metro and isolated PostgreSQL are stopped. Other workspaces and the phone’s usual Metro were left alone.

Draft [PR #394](https://github.com/opencore-x/lucidity/pull/394) now contains recurrence and reminder delivery, stacked on `task-foundations-review` / [#392](https://github.com/opencore-x/lucidity/pull/392). I read current #23, #460 and #405 and posted the implementation, test evidence and credential blocker; their statuses remain pending. Disk space is 8.7 GiB after cleanup. The working branch stays `lucidity-reminders-calendar`. No squash, merge, deployment or release has run. Before merging the base, I will retarget the child to main and preserve both commit histories.

## Merge checkpoint (27 September)

I merged [#392](https://github.com/opencore-x/lucidity/pull/392) into main with merge commit `e39a0ed0`, preserving its individual commits. Its overlap with the newly merged Android speech work was confined to `useVoiceInput`: automatic startup keeps the opening state and cancellation checks, while Android model readiness, error handling and background cancellation remain intact. The combined foundation branch passed 348 mobile tests, mobile typechecking and lint with 0 errors/99 warnings.

I retargeted [#394](https://github.com/opencore-x/lucidity/pull/394) to main before merging its base, then brought the merged foundations into the recurrence branch without conflicts. Before the recurrence merge, the combined tree passed 359 mobile tests, API/web/mobile typechecks, shared/database/MCP builds and mobile lint with 0 errors/105 warnings. The database migrations are unchanged from the 314-test API validation above. GitHub reports no PR checks, so these are local validation results. The merge keeps the original commits; no squash.

APNs credentials and successful physical reminder delivery/tap verification remain pending after the code merge. Server sending stays disabled by default. I have not run a production migration or published a mobile build as part of this merge.

## Remaining work after merge (27 September)

PRs #392 and #394 are merged with their individual commits preserved. The other workspace merged #395; I brought main at `9fb4c02e` into this workspace before continuing. I will keep the remaining changes in focused commits: the chosen Quick actions label, deterministic recurring-reminder parsing, command execution and Undo, then rollout receipts. Calendar and the missing voice-task investigation remain deferred.

The selected public name is Quick actions. The first change updates the prompt, accessibility labels and both Voice settings footers while retaining existing stored mode values and review-job identifiers. Next I will make “remind me the day before at 10pm” save a calendar-day rule on a repeating task, verify deployed migrations/API and refresh the installed MCP integration. APNs credentials, a new closed-app delivery/tap check, a compatible beta update and applying the birthday rule remain rollout work.

Production rollout checkpoint: Render automatically deployed #394 as `043b13f8` while the database still ended at migration 0048, producing missing-column errors and failed task reads. I saved a full custom-format PostgreSQL backup (740,046 bytes, archive catalog readable) and a separate task/comment/project snapshot privately under `.context/db-rollout/`, then applied 0049–0055 with `db:migrate`. All migration hashes now match the journal. Counts remained 712 tasks, 517 comments and 38 projects; 163 occurrences were backfilled and no devices were registered. Authenticated MCP reads of the birthday and #405 succeed again. Push remains disabled pending credentials and physical proof.

The follow-up implementation has focused commits for Quick actions naming, relative reminder parsing, phone mutations/Undo, the named-task command path and older-client compatibility. Verification passes: 138 shared tests, 38 decision tests, 372 mobile tests, 315 API tests with no skipped database suites, and 20 MCP tests. Mobile/API/web types and package builds pass; mobile lint has 0 errors/105 warnings. The Android speech merge introduced native modules without changing runtime `3`; a separate fix sets `4-android-device-speech`, so current Android needs a native build. The installed iOS 0.4.1 (1198) archive confirms the compatible `7-icloud-journal-watch-capture` runtime and beta channel.

EAS created APNs key `8W3325NZ69` using the existing Keychain Apple login and assigned it to both `com.lucidity.app.dev` and `com.lucidity.app`. No prior key was revoked. The isolated phone harness is ready again on API 3109 / Metro 8098; the iPhone is locked and an unlock request is pending. Production sending remains disabled until the new delivery check.

Render now has `pnpm --filter @lucidity/db db:migrate` as its pre-deploy command, verified by reading the service configuration back. This prevents a future API deploy from going live before its migrations succeed. The next deploy will verify the hook in Render itself.

I installed a standalone MCP snapshot under `~/.lucidity/integrations/task-foundations-f3f59fd6/`, verified its 40 tools and authenticated task reads, then repointed the existing Codex and Claude Lucidity entries. All other configuration and environment fields are preserved; private backups sit beside the installation. Existing connected sessions retain their old schemas until reconnected. I did not restart the shared daemon or change its jobs.

After reading the live birthday, I applied `{daysBefore: 1, time: "22:00"}` in `Asia/Kolkata` and cleared its one-time override. Readback confirms the yearly task, unchanged UUID and due date 25 September 2027, with the new repeating rule. This saves the intended schedule; it is not evidence of notification delivery.

## Beta rollout checkpoint (27 September, 02:50 IST)

I merged [#396](https://github.com/opencore-x/lucidity/pull/396) with all 11 focused commits preserved, then prepared mobile 0.5.0 in the separate release commit `1789e323` and merged [#397](https://github.com/opencore-x/lucidity/pull/397). Main `67231e05` is live on Render. Its pre-deploy migration command succeeded before startup. An authenticated command request returns the birthday and `{daysBefore: 1, time: "22:00"}` as a clarification option; I did not execute that proposal or complete the task. The extra compound-count regression brings shared tests to 139; decision tests still pass all 38.

The iOS beta update is published: group `33716acd-ad4b-44be-b5fb-c9e6a176e3f1`, update `01a0df89-4e95-7ef4-930e-323478059490`, runtime `7-icloud-journal-watch-capture`. I fetched the update manifest with the installed app's platform/runtime/channel headers and verified version 0.5.0 and `com.lucidity.app`. This proves publication and compatibility routing, not installation on the phone. Expo Doctor passed 18/21 checks; the existing local EAS CLI/config-plugin dependencies and recommended patch-version differences remain reported. Brand assets and five update-script tests pass. No native dependencies were upgraded for the iOS OTA.

Android's EAS cloud build was refused because the free plan's build credits are exhausted until 1 October. It reserved versionCode 1197 without producing an artifact. A local attempt reserved 1198, then I stopped it before Gradle to include Firebase setup after Google Cloud sign-in became available. No Android 0.5.0 artifact has been submitted. The local release script requires at least 8 GiB free; recheck disk before restarting. I removed this attempt's temporary build tree and refreshed only the release worktree's dependencies. The usual phone Metro and other workspaces were left alone.

Google Cloud is authenticated as `dev@opencore.in`, owner of existing project `opencore-lucidity` (839783680623). I enabled Firebase/FCM management and registration APIs, created `lucidity-push` with the Firebase Cloud Messaging API Admin role, and assigned its private key to EAS FCM V1 for `com.lucidity.app`. The private JSON stays outside the repository under `~/.lucidity/credentials/push-2026-09-27/` with owner-only permissions. Firebase project activation still returns 403 despite all four required IAM permissions being present. The Firebase console terms check is pending; Android app registration and public `google-services.json` must follow before building. Do not claim Android push works from the uploaded key alone.

I read #23 and posted the rollout and verification checkpoint using explicit Codex/GPT-6/Conductor attribution. The live birthday's 2027–2030 occurrences each resolve to 24 September at 22:00 Asia/Kolkata. #405/#460 still need the final delivery/release outcome. The physical iPhone remains locked; the isolated 3109/8098 harness is ready but has not scheduled another notification. Production server sending remains disabled.

## Firebase setup checkpoint (27 September, 03:14 IST)

Firebase is active on the existing `opencore-lucidity` project after the explicitly approved terms step. Both `com.lucidity.app` and `com.lucidity.app.dev` are registered, and EAS has the dedicated FCM V1 credential assigned to each. A validation-only FCM request authenticated as `lucidity-push` returned HTTP 200 without sending a message. The public client configuration is committed in [#398](https://github.com/opencore-x/lucidity/pull/398); private signing and service-account keys remain outside the repository with owner-only permissions. Mobile typechecking and Android prebuild pass. Android now uses runtime `5-android-push-speech`; iOS keeps its existing runtime.

The EAS local attempt reserved Android build 1199, but its redundant dependency install spent time and disk on other platforms. I stopped it before Gradle and switched to the repository's local release script using the existing EAS upload key and the same reserved build number. The fresh checkout needed Skia's Android libraries copied from its installed dependency, and RNAudioAPI downloads its native libraries on the first build. The build guard stops only this build if free space falls below 3.5 GiB. No Android artifact has been submitted yet.

The iPhone is now unlocked and running the isolated test screen. A synthetic yearly occurrence is scheduled for 03:14 IST, with the app moved to the background. This harness temporarily persists Metro 8098 so a notification cold launch can reach the test, then restores 8090 when the dated occurrence opens or the test registration ends. Production sending remains disabled until delivery and the tap destination are verified. I posted the credential resolution and remaining acceptance to #405; its wider message/feed push work remains open.

## iPhone comment entry (27 September)

The user chose to keep the description and subtasks together, including their existing spacing. Add Comment now has its own inset-grouped card below Activity, so collapsing the timeline keeps comment creation available. Read-only tasks still hide the action. Android already keeps Add Comment outside its collapse condition. Mobile typechecking and targeted iOS sheet lint pass (five existing warnings, no errors); physical-phone visual verification follows this focused commit.

## Daily planning exploration (27 September)

I checked main and the current Today screen before exploring daily planning. Today currently groups due and overdue tasks; personal planning needs a separate selection without changing project deadlines. The chosen product direction is a clean greeting and planning invitation before showing the task list, with Today still directly accessible. The proposed flow accepts free-form speech, links existing tasks, suggests new ones and lets me review my day before saving it. Calendar integration remains deferred.

Three opening directions and a shared clickable HTML walkthrough are in [.claude/design/day-planning](../.claude/design/day-planning/README.md). Open space, The big question and One thing first explore different hierarchy, copy and voice entry. No visual option is approved yet. The walkthrough uses local fixtures and simulated voice, with draft retention, editable new tasks, a main focus, completion/undo and a Today bypass. Desktop and narrow-phone browser checks pass. Native UI, real speech matching, daily-plan storage and rollout are not implemented by this design study.

## Combined phone checkout (27 September, evening)

I merged main through 1fe6174f, including PR #406's database-idle fixes, into this branch with merge commit 1b42b7f6. The API and workspace dependencies build, mobile typechecking passes, and the five task-worker tests pass. The separate Add Comment change and both planning-study commits remain in this checkout.

Metro had stopped. I restarted it from this workspace on 8098 and relaunched Lucidity Dev on the paired iPhone with 192.168.1.6:8098. Metro served the iOS bundle successfully. The phone still uses https://api.lucidity.my for REST and the hosted daemon relay. I checked the local API setup, but its missing Quick actions configuration would return 503 for server-interpreted commands; I restored the existing hosted API override before starting Metro. No local API or second paid capture worker was left running. The phone launch argument selects this Metro for this launch; the persisted bundler setting was not changed.

## Selected daily planning direction (27 September)

The selected opening is The big question (option two), with Open space’s full-width microphone button and secondary typing action. Option one remains a liked alternative. I updated the HTML study to show that combination. The follow-up direction is to preserve the HTML designs for future exploration and adapt the current app implementation to Expo UI, its existing bold DM Sans card typography, adaptive surfaces and native Liquid Glass controls on iOS. This supersedes my initial plan to closely reproduce the HTML palette and styling. The capture, review and planned-day screens still need refinement; this selection does not change the rest of Lucidity’s theme or mean the mobile feature has shipped.

## Closed-app iPhone reminder acceptance, 28 September, 22:52 IST

The paired iPhone received a real server push while Lucidity Dev was fully swiped away. The owner confirmed the alert arrived and was tapped. The phone opened task `01a0e908-4695-7fb4-b00e-bb1f40ecb0f9`, occurrence `47d816bd-4b00-47d6-9fe7-44fc18281df7`, dated 28 September, matching the scheduled annual test occurrence exactly. The local worker sent it at 22:52:00.412 IST and Expo's receipt returned `ok`. This resolves the earlier APNs `InvalidCredentials` failure for the installed development app. It does not establish delivery for the separate TestFlight bundle or a physical Android phone.

The fixture used a new synthetic PostgreSQL database on port 55349, API 3109 and temporary Metro 8101. No live task data was changed. I removed its device registration and push token, stopped both temporary servers and removed the temporary app entry files. The sanitized result is `.context/closed-reminder-result.json`. The phone was relaunched on the usual workspace Metro 8098, with the local planning API on 3001. Production server reminders remain off while release-app and Android acceptance are outstanding.

## iOS task sheet bottom clipping, 28 September

The reminder screenshot exposed a blank band beneath the task list. The recursive subtask sheet has a zero-height anchor, but its parent VStack still added 12 points between that anchor and the content. That gap also prevented the native List from extending into the bottom safe area. Setting only that stack's spacing to zero restores scrolling to the sheet edge without ignoring keyboard or container safe areas.

I reproduced the cutoff in the existing synthetic task-sheet fixture on an isolated iPhone 14 Pro / iOS 26.5 simulator. The list's accessibility frame now ends at y=844 instead of y=799.87 at the medium detent, recovering about 44 points. Light/dark appearances, medium/large detents, opening and dismissing a nested subtask, reaching Add Comment/Delete Task, and the comment composer above the keyboard were checked. Screenshots are in `.context/task-sheet-{before,after-dark,after-light,child-dark,bottom-dark}.png`. Mobile TypeScript and lint passed (lint reports existing warnings). This is an iOS-only change; Android is untouched. Metro 8098 serves the fix for the phone preview; no store update was published.

## Approved deletion policy, 29 October 2026

The original Trash/identifier migrations shipped with the [27 September release](mobile-release-2026-09-27.md). Task #148 now has explicit approval for a fixed 30-day Trash period. Delete immediately hides a task from ordinary lists and AI searches. Restore keeps its UUID, project task number, comments and history. Completed tasks remain indefinitely unless explicitly deleted. Task numbers are never reused; project ownership, transfer aliases and same-batch subtree restoration keep their existing behavior. The September assumption above records the earlier decision state and is no longer an unresolved retention choice.

Trash now shows the scheduled permanent-deletion timestamp and offers Delete permanently behind a confirmation on iOS and Android. That explicit action removes the whole trashed subtree, including independently trashed subtasks, and checks write/private-request access for every descendant. A restored or re-deleted task invalidates an older confirmation. Restoration and permanent deletion share the existing permission/lifecycle lock so a losing restore returns an unavailable task response instead of a successful empty payload. Permanent deletion requires a server connection and is never queued for later offline replay.

Migration 0082 shares the content cleanup between early deletion and the existing bounded hourly retention worker. The 30-day boundary ends restoration immediately; physical cleanup happens in subsequent worker batches. Task content, comments, activity, occurrences and sync projections are removed, while focus/notification title copies and capture suggestions are cleared. Minimal deletion identities, identifier aliases and existing billing/idempotency receipts remain. Independently retained moderation-report evidence follows the existing reporting policy; deleting a task does not erase that evidence.

This branch has only been exercised with synthetic fixtures in a new local PostgreSQL database on 127.0.0.1:55489. No production migration, retention sweep, purge, release or deployment was run. All 521 API tests passed with real database suites enabled, including 11 Trash/retention tests. API build, mobile types, mobile lint (zero errors, 108 warnings), Android static coverage and both Undo unit tests passed. Native iOS cancellation/deletion passed in light and dark at default and accessibility-large text sizes; inspected captures are indexed in the [native reference](design-references/lucidity-ui.md). Android native interaction and physical-device acceptance remain unverified.

Rollout order: apply migration 0082 and deploy the API before distributing mobile builds or updates with the new permanent-delete control. This PR performs none of those rollout steps.
