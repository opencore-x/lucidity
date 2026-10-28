# Android release readiness, 28 October 2026

Task #522 is the live checkpoint; #460 owns the coordinated launch gate and #509
keeps existing platform-appropriate features in scope. Public iOS and Android
releases should land within 1–2 days of each other. Neither platform is cleared
for publication by these checks.

**Current checkpoint, 28 October:** [PR #501](https://github.com/opencore-x/lucidity/pull/501) is open, not merged. Its 11 implementation/evidence commits through `2fa1169a` are pushed on `wt/opencore-lucidity/01a1805f-930e-7323-ab83-ff4055689a92`. The publishing agent reran the complete mobile and SQLite suites at that exact revision: 564 and 46 pass. This handoff follow-up changes documentation only and reuses those results. GitHub's scope job did not start because of failed account payments/spending limits; downstream checks were skipped. No code-review comments were present when reviewed.

Task #525 is the current Play status: English listing text/icon drafts, category/contact information and six declarations are saved and reload-verified. Four declarations remain (reviewer sign-in, content rating, target audience and Data safety), alongside final screenshots/feature graphic and candidate eligibility/permissions checks. The audience decision (adults versus ages 13+) is unresolved. Apple login is explicitly deferred until the owner has the computer. The Console snapshots below are earlier history, not the current outstanding-work list.

Next owners: #522 retains the Android acceptance gaps below; #445/#527 own physical Play install/update and fresh signed candidates; #525 owns store material/privacy declarations; #526 owns working Code/Squad reviewer access; #509 owns final configuration; #508/#511/#512 retain live reporting, message and Apple acceptance; #528 owns authorized submission/publication. Review and integrate PR #501 before building candidates. No merge, candidate build or app publication is authorized by this checkpoint.

This checkout started clean at PR #497 merge commit
`7884a8477513dfa20322beaf5f04843be7186528`. The updated #522 handoff records the
production API deployment at 02:57 UTC and verification of migrations 0079–0081.
That supersedes the deployment blocker in
[the 27 October report](release-readiness-2026-10-27.md). Apple credentials and
real revocation acceptance remain open according to the handoff.

## Focused fixes

| Commit | Change |
| --- | --- |
| `c2276b9f` | Map `archivebox` and `chart.bar` to Android icons. |
| `d177b572` | Share reminder options/update semantics; implement Android reminder rows and native date/time controls. |
| `cbdd00b5` | Distinguish missing exports/icons from fallback coverage; follow actual Android dependencies. |
| `9f7fc620` | Implement menu-style pickers, scrollable action sheets and disabled choices. |
| `de1567c4` | Replace the unreachable Android standup prompt with a name/project form. |
| `d388a3df` | Replace the null request sheet with create/edit fields, date, privacy, voice, assignment and reporting controls. |
| `81fb3401` | Expose project/milestone row actions through Android menus. |
| `4c54278a` | Restore Android task/tab ordering with pinned/minimum safeguards. |
| `58bb9288` | Keep Android chat assignment links outside the native message menu; preserve reporting. |
| `06327b08` | Add isolated native consent disclosure, failure/retry and withdrawal preview. |

## Evidence and its limits

The Android emulator is `Medium_Phone_API_36.1`, arm64, 1080 × 2400 at density 420.
Its installed debug client is **0.2.6 (1338)**, target SDK 36, using current checkout
JavaScript through isolated Metro previews. This is not the signed Play candidate.
No physical Android device was attached. The previews replace identity, API writes
and destructive effects; they cannot prove live delivery or backend authorization.

| Check | Result |
| --- | --- |
| Mobile unit tests | 564 pass in the publishing agent's complete rerun at `2fa1169a`, recorded in #522 and PR #501. The preserved original log has 562; two chat regressions were added afterwards and are included in the complete rerun. |
| SQLite integration | 46 pass, including reopen, durable retry, account switching and `SQLITE_FULL` recovery; the publishing agent also reran all 46 at `2fa1169a`. The simulated disk-full log is expected. |
| Mobile typecheck/lint | Final typecheck passes; lint has 0 errors and 109 existing warnings. |
| Android export | Production-mode local Hermes export succeeds with real public mobile configuration, task sync off (before the final chat fix, which passed native Metro bundling and typechecking). No upload/publish. This is JavaScript validation, not a native AAB build. |
| Reminder native fixture | Day before persists `daysBefore: 1`, `09:00`, `Asia/Kolkata`; None clears `recurringReminder` and `reminderAt`. One-time/readonly/permission contracts pass unit tests; native one-time, completion/undo and physical delivery remain open. Notification delivery is mocked. |
| Standup native fixture | Name entry and Project 12 selection; failure keeps draft; retry records the selected project and entered name. |
| Request native fixture | Native date dialog selects Oct 30; retry records quantity 4, Project 12, notes and `isPrivate: true`. Larger text (font scale 1.5) project menu scrolls to Project 12. |
| Row-action fixture | Menu opens and Edit records the expected sample-project callback. |
| Shared-task report fixture | No guessed author/block control. Failed submission retains the form; retry succeeds. Fixture rejects a changed report ID, so success establishes retry identity. |
| Profile safety fixture | Block and unblock require confirmation; blocked state changes to an Unblock action. |
| Unavailable report fixture | Settled error offers Try again and no Send action. |
| Task/tab ordering | Native Move down updates task/tab order; Move to menu removes a nonpinned tab; pinned/minimum controls stay protected. |
| Consent | First save fails without losing disclosure; retry enables AI; Turn off persists across route reopen; native prompt decline keeps it off. Server cancellation is mocked. |
| Chat | Short/multiline incoming and outgoing messages readable in light/dark; long press reports message 013 to the correct peer. Assignment link interception reproduced and fixed; task opens at normal/1.5 text scale and direct report targets assignment message 011. Live delivery remains unverified. |
| Deletion | Mistyped email rejected; wrong verification code shows an error; valid verification returns to confirmation; simulated server failure keeps the email; retry reaches Signed out. Live Clerk and device cleanup are mocked. |

Reproducible fixtures live in `apps/mobile/scripts/android-release-preview`,
`android-task-preview`, `messaging-safety-preview`, `account-deletion-preview` and
`chat-preview`. Before worktree removal, all 47 top-level files from `.context/android-522/` were archived with provenance and a per-file SHA-256 manifest. The archive was hash-verified and saved using Lucidity `attach_file` to Notes at `Artifacts/Lucidity/8c71d63d-9f5a-4df3-9081-1e4d71ab552a/android-522-evidence-2026-10-28.zip` (1,517,874 bytes; SHA-256 `f233a37603b84fa10c29193e0722640d277d383b2d010c1da2aa4ac11cf78d18`). This durable copy contains screenshots, logs, accessibility trees and local test helpers. Rebuildable export assets/bundle are excluded; the export receipt is retained. The later 564-test rerun is recorded in #522/PR #501, not in this archive's older 562-test log. Debug DateTimePicker emits a deprecation warning for its
supported `onChange` callback; the developer banner was dismissed before retrying.
Free disk stayed above approximately 3.9 GiB and was around 6.3 GiB after export.
The emulator became unresponsive during one deletion input attempt. After stopping unused preview servers, a fresh attempt completed the full synthetic flow. No unrelated caches, installed candidates or user work were removed.

## Audit of the original 29 fallback consumers

Metro resolves Android twins first and redirects shared `@expo/ui/swift-ui`
imports to `shims/swift-ui/index.tsx`. The table classifies source and interactions;
**source coverage is not an end-to-end acceptance pass**. Paths are relative to
`apps/mobile`. The final checker finds 31 reachable consumers: the original 29 plus deliberate
fallback imports in the implemented request sheet and Android project task list.
Both checker modes pass; the schedule DatePicker audit hint remains.

| Original consumer | Finding / remaining acceptance |
| --- | --- |
| `app/(tabs)/(dashboard)/due-today.tsx` | Shared layout and Android task components; native task creation/filter/completion still needs candidate acceptance. |
| `components/native/project-header-title.tsx` | Layout/text/button fallback; native header target/layout acceptance pending. |
| `components/projects/project-screen.tsx` | Android task rows and virtualized project list; Android report/add headers exist. Ignored ordering callback fixed with explicit Android controls; native movement passes. |
| `app/(tabs)/(dashboard)/milestones.tsx` | Fallback discarded Delete action; restored through row menu. Full creation/detail permissions pending. |
| `app/(tabs)/(projects)/projects.tsx` | Fallback discarded Edit/Delete; restored through row menu. Full project workflows pending. |
| `app/(tabs)/(chat)/chat.tsx` | Shared list/layout with native Android children; live unread/reconnect acceptance pending. |
| `app/(tabs)/(chat)/connections.tsx` | Text entry and add/accept actions exist; live relationship/permission acceptance pending. |
| `app/(tabs)/(search)/index.tsx` | Layout/tap controls exist; query/navigation acceptance pending. |
| `app/api-key.tsx` | Shared layout/buttons; actual copy/revoke acceptance pending. |
| `app/chat/[id].tsx` | Android chat components and native menus; current synthetic and live delivery acceptance tracked separately. |
| `app/invite/[token].tsx` | Shared layout/buttons; real valid/expired invitation acceptance pending. |
| `app/journal/[date].tsx` | Android SegmentRow implements expand/correct/delete actions; live storage acceptance pending. |
| `app/journal/index.tsx` | Android segment controls exist. Private Journal explicitly requires a separate Android vault connection; this is a product limitation to resolve/record under #509, not a missing-renderer diagnosis. |
| `app/milestone/[id].tsx` | Shared layout and Android task children; detail/report/permission acceptance pending. |
| `app/notifications.tsx` | Shared list/menu; long action menus now scroll. Live notification navigation/delivery pending. |
| `app/org/[handle].tsx` | Shared profile/layout/buttons; join/access/report acceptance pending. |
| `app/organizations/[id].tsx` | Text fields and role menus exist; owner/admin/member/suspension acceptance pending. |
| `app/organizations/index.tsx` | Existing Android inline creation branch already avoids `Alert.prompt`; live creation/join acceptance pending. |
| `app/procurement/[orgId].tsx` | Shared list/filter/assignment controls; reachable null request sheet fixed. Live assignment/content permissions pending. |
| `app/profile/[handle].tsx` | Shared profile/tap controls and report route; live profile/navigation acceptance pending. |
| `app/profile/edit/index.tsx` | Observed-state text inputs are supported by the fallback; save/error/avatar acceptance pending. |
| `app/project/[id]/settings.tsx` | Android child editors plus shared ListRow; no reachable fallback schedule DatePicker identified through this import. |
| `app/review.tsx` | Shared layout with platform-resolved children; proposal accept/reject/undo acceptance pending. |
| `app/settings.tsx` | Shared navigation rows; consent/deletion routed to cross-platform native UI. Account-switch acceptance pending. |
| `app/standups/[orgId].tsx` | Confirmed `Alert.prompt` failure fixed; native synthetic creation/retry passes. |
| `app/tab-bar.tsx` | Fallback ignores List.ForEach move/delete gestures; explicit Android menus now pass native ordering checks and preserve pinned/minimum slots. |
| `components/automations/nativeRows.tsx` | Contains noninteractive fallback DatePicker, but project settings imports ListRow. Android create/detail screens use `controls.tsx` ScheduleFields with text time/timezone inputs. Keep the static warning as an audit hint. |
| `components/ProjectSheet/ProjectShareSection.tsx` | Segmented/tagged pickers supported; disabled choice behavior fixed. Live visibility/invite/member-access acceptance pending. |
| `components/RequestSheet/request-assignee-menu.tsx` | Shared menu is functional and now scrolls/respects disabled actions; live assignment permissions remain unverified. |

The shared List still deliberately omits pull-to-refresh because of a documented
Android zero-height rendering failure. Explicit retry and refetch behavior must
be checked on the final workflows; the checker cannot certify modifiers. Generic
List.ForEach move/delete gestures also remain unsupported; known reachable tab
controls are handled explicitly. No blanket claim of 29 blank screens is valid.

## Historical Google Play read-only assessment

This was the early 28 October snapshot, superseded by #525 and the current checkpoint above. At that time the signed-in Console showed an **organization account**, Lucidity
as a **Draft app**, **production inactive**, and internal **0.14.0**, released
October 26, available to testers but not reviewed. The initial setup dashboard
locks production behind setup completion.

- App content lists **10 declarations needing attention**: privacy policy, ads,
  sign-in details, content ratings, target audience/content, Data safety,
  Advertising ID, government apps, financial features and health apps.
- No default store listing exists. Category/contact details, descriptions and
  current Android screenshots still need completion.
- No pre-launch report is available. The protection overview reports automatic
  protection active; the final signed candidate's certificate, version code,
  target SDK, supported devices and runtime still need artifact verification.
- The repository's Android runtime is `8-android-chat-artifacts`. Production uses
  channel `production` with task sync off; `play-internal` uses `beta` with sync on.
  Final candidate configuration must be decided and accepted explicitly.
- Play installation/update retention and closed-app reminder delivery remain
  physical-device gates in #445. Emulator/sideload results do not satisfy them.
- Reviewer sign-in and a working Code/Squad account/computer/provider environment
  remain required. No reviewer should need to purchase provider access.

The [new-personal-account testing rule](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)
does not automatically apply to this organization account. Verify current Console
eligibility when preparing the candidate. Check the current
[target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en-EN)
and both in-app and web deletion paths under the
[account-deletion policy](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en).
A policy checklist alone cannot establish review approval or a launch date.

## Remaining release gates

The remaining work is tracked in the current checkpoint above. Use disposable live accounts for reporting,
moderation, deletion/re-signup, consent/withdrawal, auth/history isolation,
offline/reconnect, notifications and paired-computer workflows. Verify Notes and
Journal storage availability explicitly. Build and inspect a fresh signed Android
candidate containing these commits, complete physical Play fresh-install and
upgrade retention, finish Console setup and reviewer access, and coordinate the
two approved releases within the requested 1–2 day window. No deployment,
submission, promotion or public release was performed by this work.
