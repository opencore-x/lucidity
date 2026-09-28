# Daily planning

Work for Lucidity #8, begun 27 September 2026. The saved HTML exploration is in
`.claude/design/day-planning/`; it is a reference for composition, not app styling.
See [native UI references](design-references/lucidity-ui.md).

Current checkpoint: mobile 0.6.1 is merged and published to both beta platforms. Dashboard is the landing page; Today opens planning, with the old task list in its footer. See the latest entry below and the [release receipt](mobile-release-2026-09-28.md). Earlier entries retain their original testing history.

## Agreed direction

- Keep Dashboard as the app's landing page. Today opens with the date and a bold “What matters today?” (the personal greeting was removed on 29 September), with the previous due-date list available through a footer link.
- Use option 2's composition with option 1's full-width microphone action and a
  secondary typing action. Adapt to Lucidity's DM Sans, semantic colours and Expo
  UI controls, including native glass on iOS.
- Speak freely, review suggested existing-task links and new Inbox tasks, choose
  a main focus, then save. Recording starts with the first microphone tap.
- A plan is personal and dated. Planning a task changes neither its deadline nor
  its project, assignee or team priority. Today and the Deck stay accessible.
- Return to the saved plan later that day. Offer unfinished work from the previous
  plan, without automatically moving it. Preserve previous plans.
- Calendar views, external calendar sync and time blocking remain deferred.

## Implementation and commit boundaries

1. Persist private plans and stable task/occurrence links. Save new Inbox tasks
   atomically with the plan; reject conflicting edits and make retries safe.
   Test authorization, deadlines, recurrence, deletion and concurrent saves on
   isolated local PostgreSQL.
2. Interpret the whole transcript through Lucid's thinking provider, then retrieve candidates per action and validate task matches. Resolve project task numbers and accessible tasks; ambiguous matches require review. Interpretation makes no task changes. Preserve words on failure.
3. Add native welcome, capture, review and saved-plan screens using current
   navigation, typography, controls and voice input. Preserve drafts, support
   typing/manual selection, and keep due-date Today available.
4. Verify types, lint, focused functional tests and native layouts. Save useful
   synthetic screenshots with platform and state metadata.

## Initial implementation (28 September, navigation superseded below)

The welcome, speech/text capture, reviewed task links, main focus, manual picker,
saved plan, completion and previous-plan carryover are implemented. The home route
opens planning; the previous Dashboard lives at `/(dashboard)/deck`. Both Today
and Deck remain one action away. A server without planning routes falls back to
the existing Dashboard.

Private plans use optimistic revisions and idempotent mutation IDs. New Inbox
tasks and the plan save in one database transaction. Repeated tasks link to the
selected occurrence, and every server read rechecks access to linked tasks.
Interpretation is read-only and uses the paired computer's thinking provider, with specific questions for unclear actions or task matches. It no longer consumes the Jev capture allowance. SQLite keeps drafts per account, API environment and day, including failed save requests. The earlier decision-provider implementation and its failed phone review are retained below as history.

### Verification

- 21 focused tests pass: shared contract (2), interpretation (5), PostgreSQL/API
  plan persistence (7), interpretation routes/access/allowance (4), mobile draft
  logic (3). PostgreSQL tests use an isolated local database, never Neon.
- API and supporting package builds pass. Mobile typechecking and iOS/Android
  Metro bundles pass. Full mobile lint reports 0 errors and 105 existing warnings;
  focused planning/preview lint is clean.
- Two native iOS XCTest scenarios pass on iPhone 14 Pro / iOS 26.5. They exercise
  first-tap recording state, linking Lucidity #37, new Inbox tasks, a lost save
  response and retry, task completion, reopening, fast typing, and a draft
  recovered after app termination with the API unavailable.
- SQL readback after native testing confirms exactly one of each new Inbox task,
  plan revision 2 with three links, and the existing task's original deadline.
- Native testing caught and fixed stale React values overwriting fast native
  keystrokes. Fields now own their native text; dictation and resets write
  explicitly. Draft recovery and authoritative reads on Save also have fixes.
- The broader Android audit still reports its existing unmapped `icloud` and
  `guitar` symbols and 26 older SwiftUI surfaces without Android twins. None are
  introduced by planning. Android runtime UI has not been tested in this increment.

The [native preview and reproduction steps](../apps/mobile/scripts/day-planning-preview/README.md)
use real controls, routes and storage with **synthetic speech and AI responses**.
They do not verify hardware dictation or the live model. Screenshots and their
provenance are in the [UI reference gallery](design-references/lucidity-ui.md).

## Initial rollout and remaining acceptance (historical)

The phone preview now reads this workspace's local API on 192.168.1.6:3001 and
gets JavaScript from Metro on 8098. This was explicitly selected on 28 September:
use a local copy of the tasks, with changes confined to that copy. Hosted mobile
clients still require the new server routes to be deployed.

Implementation and the revised UI are committed locally through `2f1d499d`; they are not merged or
deployed. Apply migrations 0056/0057 with the normal API rollout before publishing
the mobile feature. The local phone preview has those migrations applied only to
`lucidity_phone_planning` on 127.0.0.1:55349. The shared Neon schema is unchanged.

At 01:24 IST, Lucidity Dev was launched successfully on the paired iPhone 14 Pro.
Its loaded API URL was verified through the debugger, and the local server
returned 200 for the authenticated daily-plan, account, project and task reads.
The snapshot contains 716 tasks. PostgreSQL 18's dump restored into local 16 with
only the unsupported `transaction_timeout` session setting ignored. All schema
and data restored, then the normal migration command succeeded. Main was fetched
again and is fully included through `1fe6174f`.

The local launcher is `.context/day-plan-local-api.mts`, with logs in
`.context/day-plan-local-api.log`; it uses the real routes and Clerk authentication
without background workers. AI review was initially disabled; the morning
checkpoint below enables request-only review with the existing Keychain key.
Server push remains disabled. The previous `.env.local` is backed up in
`.context/day-plan-phone-env-local.before`. Restore it and restart Metro to return
the phone to the hosted API. Keep the local task copy for review until explicitly
discarded; work done there does not sync back to Neon.

A direct AI Gateway check returned HTTP 403, initially classified as
`authentication`. The morning investigation below identifies a paid-model access
restriction, not an expired key. Restore that access, verify real interpretation
with the existing entitlement, and test hardware speech on the phone before
calling the voice flow accepted. Android emulator acceptance is recorded below;
physical Android speech and provider access remain unverified.
The revised fixture now uses the real native stack, floating tab bar, Today,
Deck and task sheet; unrelated destinations remain placeholders.

Task #8 remains pending. Calendar views, calendar sync and time blocking are
outside this increment.

## Design revision, 28 September

The first native UI was rejected after phone review. The selected HTML now defines the composition, with green replaced by Lucidity's black/white light and dark palette. Keep its three-line question, small greeting/date, short supporting copy, full-width microphone action and quiet typing link. Expo UI supplies the native controls; it is not a reason to rearrange the design.

The revision removes competing actions and oversized task cards. Capture, review
and task selection are distinct steps. The saved day is a compact checklist with
one main-focus surface. Today has a quiet footer link; Deck, appearance, Activity
and Settings stay in the opening menu. Pushing Deck now offers a visible return
to My day. Closing planning preserves the draft; discarding requires an explicit
choice. The original HTML stays preserved.

Native inspection caught two navigation/input problems beyond the visual redesign:
the transparent header could overlap review after scrolling back to the top, and
large text plus the keyboard could hide capture's main action. The screen now
owns its header insets and keeps capture/review actions above the keyboard.
Editable task titles wrap, body text scales with accessibility settings, and the
already-large display headings scale up to 130% to preserve their composition.
Speech uses one continuous text surface instead of an empty field followed by
live words. Connection errors distinguish a recovered draft from a cached plan.

Focused revision commits:

- `8c4f6af5`, `e1322ec5`: typography, native controls and the simpler screen flow.
- `989529f5`, `6e439181`: home shortcuts and the contextual return from Deck.
- `df18ce76`, `6e7b4726`: navigation insets, keyboard access and large text.
- `65d3e35b`: accurate connection/draft error messages.
- `2f1d499d`: compact review cards and wrapping editable titles.

The final 02:28–02:30 IST native run passed all three scenarios using the real navigation
frame: Today and Deck return paths, first-tap recording state, review/back,
separate search, closing/resuming, lost-save retry, completion, cold reopen,
fast native title edits, offline SQLite draft recovery, opening the real task
sheet, first-tap typing and explicit discard. Speech and model responses remain
synthetic. Mobile typechecking and focused planning lint pass; the normal Android
Metro bundle returns 200. A separate run at iOS `accessibility-large` passed the
typing, resume, review and discard scenario; screenshots verify readable wrapping
titles and visible primary actions. Existing backend/draft tests remain unchanged.

The phone continues using the approved local task snapshot, API :3001 and Metro
:8098 from this branch. The main fetch at 02:18 IST included `1fe6174f`, with no
commits behind. The phone is locked overnight; the final redesign has been
inspected in the simulator, not yet accepted on the physical phone. No production
release, shared database migration or merge was performed for this revision.

## Android inspection, 28 September

The morning emulator pass uses Android 16 / API 36.1, a Medium Phone at
1080×2400 and default text size, with the existing compatible Lucidity debug
client 0.2.6 (1338). The same native planning fixture runs on :8097 / :3121,
isolated from the phone's local task copy. The AVD runs with a disposable
read-only overlay; its existing app data is not changed.

Inspection found and fixed three Android-specific problems in separate commits:

- `2a8fb1ea`: explicit monochrome Material button colours and compact secondary
  padding. A black theme seed alone still produced blue buttons.
- `241d6aca`: native icon buttons and filled vector paths. Expo UI's XML loader
  ignores stroke attributes, which had produced solid circles and missing icons.
- `f86920a9`: keyboard avoidance for capture and review. Save and Review now stay
  visible and tappable above the native keyboard.

Manual native checks passed for light/dark appearance, immediate recording state,
existing-task linking, new Inbox tasks, lost-save retry, completion/undo, picker
search/selection, title editing, Save with the keyboard open, and cold reopening.
The edited title was read back from the local API. First-tap typing opened the
keyboard and Review retained the entered text. Mobile typechecking, focused
planning lint, and normal iOS/Android Metro bundles pass. Speech and AI responses
are synthetic; this pass does not verify hardware dictation or Android large text.
Final captures are in the [UI gallery](design-references/lucidity-ui.md).

These changes remain local. Phone Metro :8098, API :3001 and its task snapshot are
retained; only the Android fixture processes and disposable emulator are stopped.

## Phone feedback and AI access, 28 September

The phone reached the local API, but Review returned 503 while request-only AI was disabled. Its error was above the scrolled content, making the tap look inert. `c417c6fb` keeps capture and save errors beside their primary action. A native iOS regression verifies a failed review remains visible with the words intact, and a retry succeeds when the fixture recovers.

`e7610057` makes Speak with a microphone the main action when capture is empty. Review appears after typing or dictation. Clear text removes either kind of input without opening the keyboard, with Undo clear until new input replaces it. Clearing words preserves selected tasks. iOS testing caught a stale native hit target when swapping Review back to Speak; distinct React keys fix that transition. Native checks pass for spoken and typed clearing, Undo, keyboard dismissal, persisted empty text after reopening, and manual selection. Android manual checks cover the same primary-action transition, typed Clear/Undo and a visible review failure. Mobile types/lint and the normal Android bundle pass. Speech remains synthetic in these checks.

The complete Gateway response says `RestrictedModelsError`: “Free tier users do not have access to this model.” The dashboard shows an active key, no expiry and $0.97 remaining under its $1 spending cap. That cap is not the team's credit balance. The response explicitly requires paid Gateway credits for Jev; rotating the key is not indicated. `2ea856c9` classifies this restriction as billing instead of bad authentication, with nine passing client tests and a successful package build. No credits were purchased and the key was not changed.

The local launcher now reads the documented Keychain entry into server memory, enables request-only AI and caps it at 100 attempts/day. It still uses `lucidity_phone_planning`, calls `createApp()` without starting workers, and disables server push. API health returns 200. Once paid model access is available, verify a real review through the phone; the restored configuration alone is not acceptance. Metro :8098 stays on this branch. Screenshots and fixture provenance are in the UI gallery; no shared database migration, release or merge was performed.

At 11:51 IST, after adding paid credits, the phone's real interpretation request returned 200. The result failed user review: it proposed a new task titled “And”, exposed “I” as an unresolved fragment, and left several clear actions inside long passages requiring manual task selection. Provider access is restored; interpretation quality is not accepted. The screenshots remain in `.context/attachments/MSsSqz`, `M4qbZS` and `Z4Y7Sk` and are not added to the public UI gallery because they contain personal planning text.

Code inspection identifies a structural problem in `packages/decisions/src/dayPlan.ts`: regex splitting fixes action boundaries before inference, Jev only classifies each fragment, and new titles are derived from that fragment. It cannot return newly composed action titles or repair the boundaries. Retrieval also considers only the first 16 non-stopword tokens and returns at most 25 candidates, so a project mentioned later can be missed. Successful fixture checks did not establish real free-form interpretation quality.

The correction proposed after that failure was to give the whole transcript to Lucid's thinking provider, extract coherent actions and focus, retrieve accessible candidates per action, then validate proposed task links before review. The following checkpoint records its implementation.

## Thinking-model review, 28 September

Daily planning now uses the existing Claude/Codex computer provider with high effort. It follows the configured code provider and model, upgrading a Haiku selection to that provider's default. The current Claude default resolves to `claude-opus-5[1m]` (Opus 5); ordinary chat settings remain unchanged. The computer must be online and advertise the new `day-plan` capability. There is no silent fallback to the fragment classifier.

The API supplies accessible projects, Lucid extracts coherent actions from the entire transcript, and the API searches separately for each action. A second model call compares candidates when any exist. The final API review rechecks access, project/task numbers and current task occurrences before returning authoritative task details. Both model calls require structured output and have no tools, workspace access or conversation resume. Only Save creates tasks or changes the personal plan. Bare task numbers and unclear matches ask for clarification instead of linking arbitrary tasks.

The mobile screen shows thinking, search and matching progress with Stop review. Words are saved before the request. Model calls and REST requests have time limits; errors and cancellation retain the draft. Re-review replaces unedited generated suggestions while preserving manual choices and edits, including removing the old isolated “And”/“I” suggestions. Candidate ranking now happens before the bounded database selection, so recent unrelated tasks do not crowd out older matches.

Screenshot inspection caught an iOS dark-mode contrast problem in the disabled progress button. `c76fcc38` gives disabled labels the theme's muted foreground, matching Android. Mobile types/lint pass and the native Stop/retry scenario passed again after the correction; the inspected capture is in the UI gallery.

The implementation is split into focused commits: provider structured output (`f2f4dcde`), shared contract and no-tools interpreter (`2f6ea4de`), daemon routing (`1da5a9aa`), API validation (`a461c0fc`), mobile orchestration (`2e7be30f`), provider-compatible JSON Schema (`3e5f8a44`), draft replacement (`8c79c946`), candidate ranking (`ca9629b0`), native Stop regression (`7fb2d76e`) and bounded server requests (`7f7b34b6`). These commits are local and unmerged.

Real provider checks used a reconstruction of the failed capture, with the same fragmented phrasing and synthetic project IDs. Claude high effort returned seven coherent actions and one specific clarification in 26.9 seconds. Its separate matching check linked the relevant Jaquar candidate and left unrelated actions new in 6.4 seconds. Codex high effort returned six coherent actions and a specific clarification in 34.6 seconds. Neither returned isolated “And”/“I” tasks. These are bounded examples, not proof of general interpretation quality. Personal transcript/output files remain in gitignored `.context/planning-live-*`.

Provider adapter tests (55), daemon room/computer tests (52), mobile core/room/draft tests (52), focused draft replacement tests (5), API thinking routes (5) and prompt tests pass. The eight focused orchestration/timeout tests also pass, including cancellation, a stalled server and invented task IDs. API/runtime/daemon builds and mobile types pass; focused lint has no errors. Native iOS scenarios 04–06 pass for failure/retry, Clear/Undo and Stop/retry. Android manual checks pass for thinking progress, Stop with exact words retained and a successful retry. Native UI uses synthetic model/speech responses and the real context/candidate/review API routes; live provider checks are separate. Screenshots and provenance are in the UI gallery.

The normal preview stays on Metro :8098 and API :3001 with `lucidity_phone_planning`, the approved local snapshot. The API has been restarted with the new routes and ranking. The daemon has been rebuilt and its existing launch agent temporarily points to this workspace's `apps/daemon/dist/index.js`; its normal configuration and hosted relay remain in use. A read-only relay observer verified `day-plan` availability. The original launch-agent plist is backed up at `.context/planning-daemon-launchagent.before.plist`. Before archiving the workspace, restore that plist after unloading `my.lucidity.daemon`, then bootstrap it again, or install a reviewed release containing these commits. The globally installed npm daemon is unchanged.

At 17:07 IST the iPhone reconnected. Lucidity Dev launched successfully with the temporary `-RCT_jsLocation 192.168.1.6:8098` argument; Metro confirms the physical iPhone session and its local day-plan/project reads returned 200. The hosted relay still advertises planning with authenticated Claude/Codex providers. This verifies launch and connectivity; the retained draft still needs a real phone review before calling the complete phone/relay/model flow accepted. Task #8 stays pending until that review. No shared database migration, production release or merge was performed.

## Accepted phone flow and beta release, 28 September

The real phone flow was subsequently confirmed working. [PR #407](https://github.com/opencore-x/lucidity/pull/407) merged the focused planning commits; [#408](https://github.com/opencore-x/lucidity/pull/408) corrected the bundled MCP version for daemon 0.7.0. Both preserve commit history. Full local validation passed 1,464 tests with no skips, plus types and lint, using disposable PostgreSQL for database suites.

Render applied migrations 0056 and 0057 and deployed the planning API. Authenticated context, plan, candidate and review requests pass against the live service. Mobile 0.6.0 reached Android beta first, then iOS beta, using their existing compatible native runtimes. Publication, routing and downloaded bundle hashes are verified; installation of these beta updates on physical devices is still unverified. Exact update IDs and validation limits are in the release receipt.

The Mac now runs the verified daemon 0.7.0 package from its global npm installation, with its original configuration and ten jobs preserved. launchd and the CLI no longer depend on this workspace. The hosted relay advertises planning with both providers authenticated. Daemon 0.7.0 is now public on npm as `latest`, with registry integrity matching the prepared archive. Metro :8098 and API :3001 remain available for Lucidity Dev with the approved local task snapshot. Calendar integration, sync and time blocking remain deferred under the broader #8 planning work.

## Dashboard and Today correction, 28 September

Dashboard remains the app's landing page. Its Today icon, card action and existing Today shortcuts now open planning. The footer opens the previous task list as “Due today”, including overdue and this-week filters. Both Dashboard and Tasks stacks have their own due-list route so Back stays in the originating stack. The Today destination remains selected while viewing due tasks or a previous plan. An API without planning support falls back to the due-task list.

All 383 mobile tests, mobile types and the normal Android bundle pass. Focused lint has no errors and one existing Dashboard hook warning. The native iOS scenario passes Dashboard launch, Today, Due today, Back, the Deck shortcut, review, save retry, completion and cold reopening. Android manually passes Dashboard, Today, Due today, Back and returning to Dashboard. These checks use synthetic tasks, speech and model responses on iPhone 14 Pro / iOS 26.5 and Medium Phone / Android 16 API 36.1. The preview's project lookup was corrected in a separate commit because its generated project key is not the fixture's formerly hard-coded value.

[PR #411](https://github.com/opencore-x/lucidity/pull/411) merged the correction with all four commits preserved. Compatible mobile 0.6.1 beta updates are published for Android and iOS from clean merge `a655fb98`; actual manifests and downloaded bundle hashes pass. Physical update activation remains unverified. Screenshots are retained in the UI gallery. The dedicated native test devices and fixture servers are stopped; the phone's regular local preview remains available.

## Today greeting and transitions, 29 September

The personal morning/afternoon/evening greeting is removed. Today keeps its date, question and menu. Changing between welcome, capture, review, task selection and the saved plan now brings in the content and its actions with a 180 ms fade and 8 pt upward settle. Reduce Motion uses a 120 ms fade without translation. The animation runs on the UI thread and does not animate page dimensions or replay on typing, recording, task completion or request progress.

Source `263c29cc`, including greeting removal `826e7084`. All 395 mobile tests, mobile types, lint (0 errors, 105 existing warnings) and a full iOS JavaScript export pass. The existing native planning fixture was checked on iPhone 17 Pro Max / iOS 26.5, debug client 1455: light/dark, first-tap typing, exact words retained after close/resume, review/back, Stop/retry, choosing a task, failed-save retry, completion, and draft discard. With Reduce Motion enabled and accessibility-large text, capture, review, back, close/resume and discard remain reachable. Native recordings cover normal and reduced motion; release-app feel and native Android verification of this change remain pending.

The [new dark](assets/ui/2026-09-29/today-no-greeting-dark.png) and [light](assets/ui/2026-09-29/today-no-greeting-light.png) captures supersede the greeting in earlier Today screenshots. Authentication, speech and model responses were synthetic; the fixture used the real local planning API, SQLite and a separate preview PostgreSQL database.
