# Native UI review lessons

I caught these mistakes while reviewing the recovery and saved-workflow screens in [PR #444](https://github.com/opencore-x/lucidity/pull/444) on 6 October 2026. The first implementation worked, but it needed a separate native design pass. Keep improving this guide when a review exposes another repeatable mistake. These are implementation lessons; confirmed aesthetic preferences stay in [taste.md](taste.md), and dated screenshots stay in [the native UI reference](design-references/lucidity-ui.md).

For a cross-screen review, start with the [UI audit guide](ui-audit.md), then use
the relevant lessons below. Its coverage record distinguishes rendered checks
from untested platforms and states.

## Keep reply actions beside the reply

The 23 November desktop review found Tag below tools, duration and changed-line
counts even though it links the reply to the composer. In commit `93cd7232`, Tag
moves directly after message content, before execution metadata. The
[composer browser check](../apps/desktop/scripts/composer-check.mjs) measures that
order and exercises hover reachability and composer tagging. Review the final
message with all metadata present; an example without tools or changes hides
the ordering problem. This does not move the user's own bubble action.

## Keep background sync out of native pull-to-refresh

The 23 November Notes report showed the list resting below its normal position
after opening the app, without a pull gesture. The Notes route passed query
`isRefetching` to its native refresh control, while foregrounding and iCloud
changes invalidate that same query. React Native's iOS refresh implementation
explicitly decreases the scroll offset when starting a refresh programmatically.
Give each list its own user-requested refresh state and settle it with that
request; background refetches must not activate the native pull control. The
browser and file drawer must not activate one another's spinners.

[Notes refresh interaction tests](../apps/mobile/lib/notes-refresh.test.tsx)
cover opening with cached data during a refetch, repeated background refreshes,
manual completion/failure/retry and independent list controls. These confirm the
route's refresh contract, not native resting geometry. Native acceptance still
needs repeated cold opens and foreground returns with cached iCloud data, plus
manual pulls and header collapse at the top and partway down the list. Preserve
the user's scroll position; do not mask the issue by scrolling to zero on focus.

## Give expanded evidence the task's full width

The 23 November desktop Plan review found that placing the entire Evidence disclosure beside the status in a flex row also squeezed its revealed paragraph into that narrow column. Keep the status and disclosure label together in the native summary, then let the evidence paragraph span the task-text column below it. The [Plan browser check](../apps/desktop/scripts/plan-check.mjs) measures both alignments with long evidence and commit hashes at wide and narrow widths, and checks keyboard toggling. Its synthetic browser captures do not establish installed-app acceptance.

## Keep device lists scannable before exposing maintenance actions

The 22 November phone screenshot showed a full-width refresh row and repeated
Rename/Remove links competing with device names, while full timestamps and build
identifiers inflated each row. Put refresh in the navigation header, keep identity
and connection/security status visible, and disclose full metadata and maintenance
actions on demand. Preserve explicit removal confirmation and new-sign-in review.
The mobile Devices interaction tests cover those actions with synthetic data;
native layout, large-text behavior and touch-target measurements still require
an available simulator or device before claiming visual acceptance.

## Keep installation identity separate from display branding

The 22 November desktop rename review found stable and tester installers both
creating `Lucidity.lnk`. Separate app IDs and profiles do not isolate shortcuts:
NSIS creates, renames and removes links by their shared Desktop/Start Menu paths.
Keep those filenames distinct even when both applications display Lucidity, and
derive the tester profile from the bundled package identity before renaming the
running app. Configuration checks cover the collision; native upgrade, pinning
and uninstall checks are still required before publishing a renamed installer.

The 29 November signed Mac launch found that Electron uses `CFBundleName` to
locate its helper binaries. Use `CFBundleDisplayName` for branding and keep the
builder's internal name aligned with the helper names. Launch the installer
bundle itself, since an unpacked Electron build can find its own default helpers.

## Recover operation timeouts before asking the user to investigate

A missing response is not proof that an operation failed. Background history and shell reads should retry quietly while preserving loaded content. For queue changes, reconcile live events or saved queue state without replaying the mutation; an unchanged queue or a successful unrelated read is not confirmation. Keep pending status in the queue, stop recovery on scope changes, and surface explicit refusals or conflicting terminal outcomes. Exercise lost acknowledgement plus lost push, reconnect, draft restoration and stale recovery completion.

The 21 November mobile sync review found that applying the first page early still left later refreshes waiting behind the archive. Keep head reads independent, reuse loaded cursor ranges, and test invalidations during both failed reads and the microtask that releases a completed read. An observer read also must not mark legacy import complete: preserve its original resume separately, recheck identity before writing, and reconcile uncertain imports from saved history. The regression fixtures cover these races without claiming physical-phone acceptance.

## Keep routine checkout changes out of replies

The 21 November phone report showed routine checkout drift as a persistent amber
warning above a successful reply. Keep branch provenance in the saved result,
but omit this non-actionable notice from both native renderers and copied/exported
transcripts. Removing only new events would leave the same noise in saved history.

## Verify status events through the durable transport

The 20 November compaction report exposed a missing daemon stream-event entry. Mobile accepted the unsequenced event, while desktop correctly ignored it; neither client could restore it from history. Renderer and executor tests alone missed this. Test new turn statuses through the real daemon socket, including sequence numbers, persistence before delivery, and reconnecting while the status is active.

## Preserve agent identity when moving a queued message into a running turn

Manual queue steering must carry the same trusted handoff metadata as a normal turn. Copying only the execution prompt exposes the routing instructions and loses the avatar, source link and agent border. Check both the immediate transcript and restored history, including when the original queue record is outside the loaded page; never infer agent identity from message text.

## Clear account settings when authentication changes

The 21 November handle setup check found a hidden Chat picker mounted beneath the
first-login dialog. Mount one setup form at a time: hidden modes must not compete
for focus or start duplicate availability requests. Scope dismissal preferences
to the signed-in account, ignore late saves after sign-out, and recheck identity
when the app returns to the foreground so a claim on another device is recognized.
At native zoom, allow the setup page to fill its flex container and scroll to its
primary action. The desktop handle fixture checks these paths with synthetic
accounts; mobile hook checks do not establish native keyboard or visual acceptance.

The 20 November Chat simplification moves private replies into the requester's transcript and shares them only through an explicit action. Inline placement must not turn a private read into a shared message. Keep the response in account-scoped component memory, ignore late reads after navigation/sign-out, and retain the server's idempotent share identity when a response is lost. The browser fixture now checks delayed optimistic sends without warning text, inline private answers, lost-share retries, recipient visibility and a private read finishing after account switching. Routine computer status stays out of the conversation; failures and choices that need input remain available.

The 17 November Devices settings review found that a list loaded into component state could remain visible after sign-out. Clear the list, open rename/removal dialogs and pending state when the account changes; ignore late responses from the previous account or an unmounted screen. The [desktop device check](../apps/desktop/scripts/devices-check.mjs) now signs out after loading the real settings component and verifies that its old device rows disappear. Mobile uses the existing account-keyed provider to replace the query cache and consumer tree. The browser check does not establish native mobile acceptance.

The 22 November Devices refinement found that the standalone fixture omitted the Settings sidebar, overstating the space available in a narrow window. Render the production Settings shell and size row actions from their content container. The device check now covers long names, scrolling at simulated 130% zoom, header keyboard focus and refresh failure with retained rows. Its accounts are synthetic and the unrelated hidden Appearance preview is substituted; native Electron zoom and installed-app behavior remain separate checks.

## Clamp the message body separately from its identity

The 17 November repository-request review found that a two-line queue clamp also clipped the avatar and sender row. Keep identity above the clamped prompt, and suppress an internal pasted-text preview when the approved message already supplies the complete text. The [request browser check](../apps/desktop/scripts/repository-requests-check.mjs) measures the two-line body below its identity and checks that approved prompts cannot be edited. Mobile layout previews must load the app fonts and clearly identify any native-control stand-ins; they do not establish native touch, keyboard or accessibility acceptance.

Agent handoffs also need a body disclosure after they leave the queue. Keep the
owner/avatar and source metadata outside the ten-line transcript preview on both
platforms, measure native wrapping rather than relying on character count, and
retain the full text for copying. Use the durable request creation time for relative
timestamps so reconnecting does not make an old message appear new. Legacy linked
replies can lack trusted sender metadata; do not reconstruct identity from their prose.

In iPhone Code, render the worker's report body with the transcript Markdown renderer
and keep the sender, outcome, and time above the disclosure. Hide a generated
continuation prompt only when its saved provenance and envelope agree. Keep it
in history and show the continuation's activity, output, and any authorized next
action. When a receipt is replayed, fold it in the transcript only if its handoff
ID and payload match. Independent requests can return identical text. On iPhone,
place the avatar, name, and robot attribution above the bordered body. Let the
disclosure's touch target supply the bottom inset when it ends the bubble. Check
short, collapsed, and expanded messages so the inset appears only once.

## Match parsed Markdown blocks to native renderers

The 11 November mobile report showed an entire table missing between two visible
paragraphs. `markdown-it` already parsed its rows, but both native block walkers
skipped table tokens. Parser support alone does not establish rendering support.
Handle tables explicitly on both platforms, retain inline cell content and
alignment, and allow horizontal scrolling with naturally growing row heights.
The [table regression and native preview](../apps/mobile/scripts/markdown-preview/README.md)
check the complete eight-row example, following prose, empty cells, nested tables
and streaming completion; fenced pipe text must remain code.
On iOS, align the text's frame as well as its multiline text: a leading frame
keeps a short cell left-aligned even when its paragraph alignment is centered.

## Keep Code terminology consistent across clients

The 8 November desktop review caught “Workspaces” and “New task” where mobile uses “Worktrees” and “New worktree”. Follow the [mobile Code menu](../apps/mobile/lib/worktree-menu.ts): Repositories, Main, Worktrees and New worktree. Use conversation for the chat and working folder for a filesystem path. Check Main and isolated worktrees separately, including settings, empty states, tooltips, dialogs and error messages. Internal protocol names do not determine product labels.

In iPhone Code, open the current repository inside Repositories to find Main and
live worktrees. Check the selected row and unread indicators inside that submenu,
including during restoration before the repository list includes the active repo.

## Review the real host's unavailable states

The 20 November desktop Chat failure came from a fixture adding conversation
`createdAt` even though the API list omits it. Validation passed in fixtures but
rejected every real conversation. Match response fixtures to the route's actual
projection, including omitted fields and empty threads; keep message timestamps
required. Test that wire shape through the client service, not only a richer
schema-shaped object.

The same review found POST /messages returns a saved message without the author
join that GET /messages supplies. Validate creation acknowledgements and reads
as separate contracts, including idempotent retry responses. Render a confirmed
send using the signed-in profile immediately; do not report failure until polling
repairs a successfully saved message. Browser fixtures must exercise this wire
shape as well as lost-response retries.

For matching Code and Chat composers, share the surface and spacing component,
but keep editor-specific hooks separate: Code's contenteditable and Chat's plain
textarea have different draft/keyboard behavior. Check both modes after sharing
styles. Put optional hints below the composer in reserved space, show one briefly
while idle, and keep private AI reply status, privacy context and its action
together instead of repeating the same status across several lines.

The 8 November [Conductor comparison](design-references/conductor.md) found that Lucidity's paired computer could load conversations but did not advertise the new editor/Git/terminal capability. Files stayed blank and Changes claimed the tree was clean; only Terminal explained that the computer needed an update. The earlier fixture supplied every capability and missed this state. Treat unknown Git status separately from a clean result, show the missing capability beside its tools, and test a connected older host alongside a fully capable fixture. The subsequent desktop simplification fixes the display and clears stale file state when capabilities change. Its fixture checks the unavailable state and recovery; that does not replace or authorize updating the paired daemon.

The 15 November desktop flicker affected Files, Changes, modals and the composer together. One daemon was repeatedly replacing its own relay connection: a retired socket's late close or error scheduled another dial over a healthy replacement. Check process uptime, relay close reasons and socket ownership before treating this as a rendering defect or a second daemon. Reconnect tests must deliver late events after the replacement opens and verify that only one relay socket remains.

## Check the actual first request when sharing navigation

The desktop simplification review found that mobile fetches Main's first history page before calling the shared pagination helper. Adding navigation metadata only inside the helper missed the real opening request. Put the explicit open marker on the caller's first request, keep pagination/background reads separate, and verify the initial-page and already-fetched-page paths. A navigation operation must not start inference, create a checkout or replay a prompt. Also cover empty initial desktop snapshots, which can arrive before the host's catalog and must not prevent restoring the last selection.

## Review iPad presentation and rotation independently

The 30 October task review showed that a medium sheet leaves little room for task content on iPad. Task details now use a full-screen presentation with a separately scrolling properties sidebar in portrait and landscape; the iPhone keeps its expandable sheet. Check the smallest supported tablet width, explicit Close and parent navigation, native menus, read-only controls and keyboard avoidance. A successful phone check does not establish the tablet layout.

For rotation checks, capture `XCUIScreen.main.screenshot()`. In this review, `app.screenshot()` cropped the landscape full-screen modal even though its accessibility frames and the whole-screen capture were correct. Inspect the image before treating a passing geometry assertion as visual acceptance. Use short controlled drags when finding a lazily rendered disclosure; a fast swipe can skip it entirely.

## Reset revealed text when steering splits a reply

The 30 October phone report showed earlier progress duplicated below a mid-run instruction until the real reply arrived. The transcript correctly split the text, but the continuation retained its bubble identity and animation state. The reveal loop only advanced when the new target was longer, leaving the old text visible while streaming. The shared `useRevealedText` hook now hides an invalid prefix during render and restarts from the new content on the next frame. Its regression uses the production steering split, fails with the old hook, and covers empty, shorter and equal-length replacements plus interrupted and saved replies. Both platform renderers use the hook; this check does not establish native or physical-device acceptance.

## Stop isolated previews after native checks

The 15 November Android Code keyboard run reached Send but threw because its
synthetic room client lacked the production composer's `snapshot().yielded`
check. Keep preview service contracts current, including stable client identity.
After tapping Send, require the transcript message outside the editor and the
draft's removal in the same accessibility snapshot; finding the draft text alone
can pass before submission. Preserve the failing accessibility tree for diagnosis.

The next Android diagnostic stopped before Send: its saved editor contained
`MMain first short` after word-at-a-time ADB injection requested `Main first short`.
Wait for the keyboard transition and pace individual native key events in this
fixture. Keep the exact draft assertion before dismissal and submission; do not
repair the field or relax the assertion to make an input failure pass.

An idle iOS recall preview accumulated enough Metro connections to exhaust the host's ephemeral TCP ports. Unrelated MCP stdio tests then failed with `EADDRNOTAVAIL` even though their authentication and routing were correct. Terminating the test app let the transport suite pass. Check the failing socket's cause and local `TIME_WAIT` destinations before changing production networking, and stop isolated preview apps after collecting evidence.

## Let Liquid Glass provide the composer surface

The iPad composer had native interactive glass over an opaque dark background. That fill hid
the glass material even though its touch response still worked. Use a transparent backing when
Liquid Glass is available and retain a solid fallback for older builds. Review the resting
surface as well as its interaction; a native effect does not guarantee a native appearance.

The 30 October FAB review found the same layering in `fabGlass` and `QueueStrip`: `FAB_SCRIM` added a 50% white or 60% black disc behind native glass. Remove that extra fill from the worktree/actions, speaker and jump controls and the queue panel. The [overview fixture](../apps/mobile/scripts/worktree-overview-preview/README.md) now includes the production workspace and session menus. Keep the workspace glass on the outer fixed-size scroll wrapper, since putting it on the menu label clips its light-mode shadow into a square. Check Android's trigger child too: applying a 56-point surface to the menu's outer wrapper leaves only the inner glyph inside its Pressable. Put the circle on the label so the visible surface and touch target match.

## Verify modified Return with a hardware keyboard

SwiftUI's multiline field can invoke `onSubmit` for Shift+Return as well as Return. Native
newline replacement can also trigger submission and resign focus. Intercept the shortcut,
suppress the submission it causes, and restore editor focus. Verify caret insertion, selection
replacement and the next keystroke, not just the presence of a newline. The isolated
`scripts/composer-keyboard-preview` probe checks those cases plus Cmd+Return steering and
plain Return submission on iOS 26.5 without sending real messages.

## Keep local failures in their original history position

A physical iPhone attachment test exposed an old “computer is not connected” reply
returning below the current conversation on every workspace refresh. The daemon
was healthy: the rejected request existed only on the phone, and history merging
appended all local-only messages after the computer's saved runs. Merge missing
turns at their original position, keeping each prompt, provider notice and reply
together. Check repeated refreshes and a cache already saved in the wrong order;
an idempotent merge alone can preserve an incorrect order indefinitely. Compare
request IDs and the live connection timeline before treating a visible old error
as evidence of a new disconnect.

## Make the next decision easy to find

I initially put the original prompt, response, tool evidence and workspace details ahead of the instruction field. A long interrupted run pushed the useful action far down the screen. The corrected review opens with what happened and what needs checking, groups supporting evidence into expandable rows, then offers one new instruction. Keep blocking errors and the reason an action needs care visible outside collapsed details. Put a failed save beside the field or action that failed; leave connection and loading errors with the screen's availability state.

The 19 November repository-request review found a successful inbox poll clearing a failed approval message. Keep read and mutation errors separate: background refresh must preserve the failed action, draft and selected worktree until retry or deliberate navigation. Check failure, refresh and retry in sequence, including that retry keeps the same prompt and submission ID. Desktop browser checks cover that sequence; phone/tablet browser previews do not establish native acceptance.

I also placed saved workflow steps above the overall result on iOS and rendered internal status strings directly. Show the outcome and summary first, then explain the steps. Labels such as “Completed” and “Needs checking” communicate more than a raw enum. Use a symbol and text alongside status color, and keep attempts and possible additional usage secondary. An uncertain action must stay visibly uncertain after a continuation is accepted. See [the review screen](../apps/mobile/components/code/run-review-screen.tsx) and [workflow status labels](../apps/mobile/components/automations/workflowProgressShared.ts).

## Reuse the whole native pattern

Importing a shared component did not automatically give the new screen the right typography, content inset or large-text behavior. Before adding a surface, inspect a nearby production screen and its platform twin, then follow its navigation, text, controls, spacing and state treatment together. For recovery and automation screens, the current reuse points are:

- [iOS rows and palette](../apps/mobile/components/automations/nativeRows.tsx), including readable-width gutters and busy actions.
- [Android automation controls](../apps/mobile/components/automations/controls.tsx) and [theme surfaces](../apps/mobile/lib/androidTheme.ts), keeping Android's existing interaction treatment.
- [SwiftUI modifiers](../apps/mobile/lib/ui/modifiers.ts), whose font wrapper applies Lucidity's font, and [font names](../apps/mobile/lib/fonts.ts), which distinguish React Native aliases from native PostScript names.
- [Header configuration](../apps/mobile/lib/headerConfig.ts), including the existing large-title content gap.

My initial iOS diff used `family: 'monospace'`; the correction uses the wrapper's `design: 'monospaced'`. Keep code and diffs selectable and monospaced while ordinary content follows the app font. Compare the rendered result, since valid types do not establish the font or spacing on a device.

Shared rows can carry defaults that are wrong for the new content. The existing `ListRow` limited its title to one line, clipping the new review status at accessibility sizes. I added an opt-in `wrap` prop for those rows while preserving existing callers. Inspect inherited line limits and fixed heights before shrinking text or changing every screen. Use minimum touch-target heights, allow content to grow, and derive bottom clearance from the safe area instead of a guessed spacer.

These grouped recovery screens are a reference for similar utility flows. They do not replace the expressive Deck direction in [taste.md](taste.md) or make every future card use this layout.

## Check the interaction in the actual screen

After dismissing a sheet, tap the same action again without navigating away. The Deck could show “Open task” while the tap handler still saw an open sheet. The [Deck action test](../apps/mobile/hooks/useAttentionCardAction.test.ts) covers native dismissal without a separate close request, a tap during the iOS animation and Android closing without a dismissal callback.

Use the production component and normal navigation in a dedicated native fixture. Put theme and connection switches on a separate preview menu so they do not change the screen's composition. The [recovery preview](../apps/mobile/scripts/recovery-preview/README.md) is a working example; it records which parts are real and which services are synthetic.

For the affected flow, check both platform implementations in light and dark, then increase system text size with realistic long content. Open disclosures, scroll to the primary action, type with the native keyboard, submit, leave and reopen. Exercise the relevant loading, empty, disconnected, saving, error and accepted states. Verify the saved value and resulting action count as well as the visible text. For recovery, a rapid double tap must create one continuation and retain held follow-ups. If a platform or state was not exercised, record that limit instead of calling the whole flow verified.

The preview itself can mislead a review. Android initially showed a blank fixture because font asset loading failed; the recovery fixture now exposes loading failures and serves its fonts through a local route. Changing Android font scale recreated the activity and returned to the preview menu, so a screenshot taken immediately afterward showed the wrong screen. Fast automated iOS typing also dropped characters during this session. Check the visible field and persisted value, and retry with deliberate native input before diagnosing a product bug. Keep fixture setup fixes in the fixture; the README holds the device-specific setup details. The 24 October repository-flow check also initially treated an offscreen SwiftUI List action as missing because its lazy row was absent from the accessibility tree. Scroll toward the action before asserting that it exists, then verify it is hittable; the [Lucid native test](../apps/mobile/scripts/lucid-preview/LucidInvocationUITests.swift) now follows that order.

The 24 October attachment preview opened an image successfully but provided no way back: presenting a bare full-screen `QLPreviewController` did not supply a Done control. [VaultDocumentUI](../apps/mobile/modules/icloud-vault/ios/VaultDocumentUI.swift) now embeds it in a navigation controller with an explicit Done action. Check dismissal and reopening for images and PDFs, including larger text, before accepting a preview flow. The [attachment fixture](../apps/mobile/scripts/artifact-preview/README.md) exercises these production controls. The physical iPhone check on iOS 26.5.2 presented Share as a popover with a dismiss region instead of the simulator’s Close button. Inspect the actual native hierarchy before interpreting a missing test selector as a product failure, and verify dismissal returns the card to an enabled state.

The same review showed an Expo exception class and Swift source location inside a missing-file card. A native error's message can contain diagnostic decoration as well as the actionable reason. Strip only the known bridge wrapper, preserve the actual reason and test both wrapped and plain errors. The waiting-state capture now shows readable sync guidance and a working Retry action. Selecting an exact file in Notes also must not start an unrelated content-index search; that search had exposed an index error above the correctly selected file.

## Keep evidence that the next review can trust

I accidentally named light captures “dark” and dark captures “light” while switching themes. Open every retained image before naming or indexing it. Wait for navigation, appearance changes and keyboard dismissal to settle, then confirm the actual screen, theme and state. A filename or successful screenshot command is not evidence of what was rendered.

Save originals under `.context/`. Copy only the useful inspected captures into the dated asset directory and index them using the [capture convention](design-references/lucidity-ui.md). Record the source revision, native client, device/OS, text size, state, fixture substitutions and remaining validation limits. A synthetic continuation or disabled automation action needs that context. Native fixture acceptance does not prove live provider access, external delivery or owner approval.

When adding a lesson, describe the observed symptom, the mistaken assumption, the correction and a source or capture that demonstrates it. Update an existing entry when new evidence changes it; mark outdated examples as superseded. Keep setup commands in the relevant fixture README and aesthetic decisions in `taste.md` so this guide stays useful without becoming another conflicting design system.

The 13 October report for #504 had 121,776 transcript-subtree profiler callbacks but only 2,032 chat-surface renders. A parent render counter misses animation work in its children: `ThinkingOrb` was publishing a new picture through React state every frame. Its regression test reproduces 600 additional React commits over 600 frames in the original implementation, and zero with the picture passed through a Skia-observed shared value. Measure the painter separately (`orb.record.ms`), since removing React commits does not remove its JS drawing cost. These checks establish unnecessary rendering work, not the cause of phone heating or a measured improvement in long-chat scrolling; those still need a phone comparison.

The 8 November desktop port shares that pure geometry and vocabulary through `@lucidity/shared`, while drawing directly to a canvas. Its regression test verifies zero additional React commits across 600 display frames, about 300 draws at 60 Hz, bounded drawing at 120 Hz, and cancellation when hidden, offscreen, paused or under Reduce Motion. Visibility must control JavaScript loops explicitly; CSS reduced-motion rules alone do not stop `requestAnimationFrame`. Keep the one-second elapsed timer and slower word changes inside the activity row, and unmount that row when the editor hides the conversation. These are rendering and lifecycle checks, not thermal measurements.

The 24 October chat preview rendered an incoming task notice as a narrow grey strip with no readable text. The long-press `MenuView` measures its React Native label inside a native host, so the notice's percentage width had no parent width to resolve against. Giving the label wrapper the window width restored the card and its 44-point task link. The same preview exposed an unnamed header popup despite an accessibility label on the React Native child; put that label on the SwiftUI `Menu` itself. The header also retained its original measured width when Dynamic Type grew the label, truncating even `@alice`. Keying its host by `fontScale` made it remeasure, verified at 92, 149 and 92 points while changing text size and restoring it. Check the native accessibility tree as well as pixels. The [chat preview](../apps/mobile/scripts/chat-preview/README.md) exercises these cases with synthetic messages.

The project-header review later that day found that an unsized animated wrapper around a title `Host` measured to zero width. Keep the native host at the root and animate the label inside `RNHostView`. A two-line title also needs an explicit 44-point host height and bounded text scaling; remeasuring width alone let accessibility text spill above and below the navigation bar. The [project preview](../apps/mobile/scripts/project-preview/README.md) checks the compact title, organization subtitle and native settings button, including changing text size and restoring it. The expanded project name remains the system large title.

The comment-link review on 24 October found two related `RNHostView` sizing failures. A cold task-sheet opening scrolled correctly, but a cached opening measured the entire discussion as a 6,732-point viewport and never reached its anchor. Measure the native sheet's available space first and give the embedded React Native view those explicit dimensions; the corrected viewport was 558–578 points. Changing Dynamic Type then enlarged the glyphs while retaining the old row heights, clipping the comments. Key the embedded host by `fontScale` to remeasure its text, and by the comment destination to reset its scroll/read state. Verify cached reopenings and live text-size changes in both directions, not just a fresh launch. See [FocusedCommentView](../apps/mobile/components/TaskSheet/FocusedCommentView.tsx) and its Android twin; the native observations here were on iOS.

## Check who supplies list-row spacing on Android

The 24 October project-header preview found that a transparent iOS grouped-list row still clips its contents to the section's rounded corners. Zero row insets cut the organization avatar and selected filter diagonally even though the card background was clear. Keep inner row insets around external controls, then check the first and last controls in a native screenshot. Removing the fill does not remove the clipping shape.

The 23 October Android project screenshot showed task titles against the screen edge, separate touching row backgrounds and no separators. The iOS screen relied on an implicit SwiftUI list section, while Android's compatibility layer only supplies the grouped surface and row insets through an explicit `Section`. Wrapping the project header and task rows in one section restores that layout on Android and preserves iOS. Avoid automatically wrapping every list child: components such as `ListBottomInset` also occupy that position and must not become padded cards. Honor the header's hidden-separator modifier when drawing section dividers, and give the Android row and filter text the shared font explicitly. Verify both the active `List.ForEach` and completed fragment branches, view-only rows, themes and larger text. The [23 October captures](design-references/lucidity-ui.md) use synthetic tasks; they also confirm that zero-subtask counts are hidden while `0/1` stays visible.


The same day's signed-in Android review confirmed that the populated project and Today rows have the corrected grouping, but Search's no-results message and the missing-profile message still touch the left edge. Both bypass `Section` and supply only vertical padding. Inspect empty and error branches independently of populated rows; a section somewhere in a screen does not cover every branch. Search also showed dark text on its dark native search header and a clipped create-task icon, which are separate from the missing section. The follow-up adds horizontal insets and centered multiline text to these standalone states, sets native search-header colors explicitly, and gives button labels their actual horizontal axis so full-width labels do not clip their icons. Today empty/error branches were inspected in source only because the live account had overdue tasks.

Use realistic list sizes alongside small visual fixtures. In this review, a project with 220 active tasks rendered, then Android's low-memory killer terminated the process (about 1.2 GB resident memory reported). The shared List is a ScrollView and mounts the active rows together. This warrants profiling and bounded or virtualized rendering; the kill alone does not isolate which component allocated the memory. Increasing emulator RAM allowed the remaining review, but is not a product fix. This was a development bundle at `78924432` on the existing Android 0.2.6 (1338) client, API 36.1, normal text size, dark appearance. The older client also lacked ParakeetSttAndroid; its error overlay was dismissed. Do not generalize these runtime findings to the current release binary without retesting it. Account-data captures remain in the workspace's `.context/android-real-data/`, not the public screenshot archive.

The follow-up also found that `Section` ignored row-background and row-inset modifiers. Its hardcoded card painted a second background behind Today filters and Tasks shortcuts that already had their own surfaces. Apply section defaults and then child overrides to each row, keeping the outer rounded container transparent. Signed-in dark-mode captures `today-final.png`, `tasks-final.png`, `search-fixed.png` and `profile-fixed.png` verify the corrected states in `.context/android-real-data/`.

The project loading path had a separate render loop: destructuring missing query data as a fresh `[]` changed the derived active-task array every render, and the local-order effect set state again. Use a stable empty fallback. Android project rows now use a FlatList while iOS retains its native List and editable-only reordering. The signed-in emulator loaded 220 active and 221 completed tasks, switched tabs, scrolled and expanded completed results. This check used a 4 GB emulator; it establishes behavior, not a measured memory reduction or a pass at the original smaller memory limit. The extracted iOS wrapper passed type checking but was not rerun natively after extraction; earlier synthetic iOS captures cover the preceding section layout.

Missing optional native modules must not throw during module evaluation. The older Android client opened without the Parakeet error overlay after switching to optional lookup, with model management reporting unavailable and six speech-engine tests passing. A later appearance/font-scale change recreated the activity but left the live content blank; normal text size was restored and the app cold-started. Light/large-text acceptance of this latest revision remains unverified on that client. Retest with the current release binary rather than treating earlier synthetic theme captures as evidence for these later changes.

## Follow Android navigation through the action

The broader 23 October pass found that an attractive row can still do nothing: Organizations used `Alert.prompt`, and Milestones used `ActionSheetIOS` to select a project. Android now has an inline organization-name form with pending/error handling and cancellation, and Milestones opens the native project menu before its existing composer. The menu was opened and a project selected; the organization form was opened, typed into and cancelled. No organization or milestone was created in the live account. Saving and mutation failures still need an isolated fixture check.

Settings also let a long trailing summary squeeze “Tab bar” onto two lines. On Android, put that summary below the label in the same expanding column, without a second flexible spacer stealing half its width. Milestone titles now wrap and use the app font, with filters outside the grouped content card. Do not display fabricated `0/0` progress while a request is pending; wait for the result, and omit the progress strip when there are no linked tasks.

Inspect both appearances even for neutral controls. The shared Android Button hardcoded black labels on prominent fills, so the light theme's black selected pill had no visible label. It now chooses black or white against the fill and passes that color to child text as well. Contrast cases have a focused test. At revision `31341a8b`, signed-in Settings and Milestones were checked at 1.4× text in light appearance after allowing activity recreation/data loading to settle; the earlier blanket light/large-text validation gap is superseded for those two screens. Captures are `.context/android-polish/settings-large-final.png` and `milestones-large-final.png`. Dark normal-text captures and organization-form evidence are in that same private directory. The native client and physical-device limits above still apply.

Remaining Android review priorities from this pass:

| Area | Evidence and next check |
| --- | --- |
| Standups creation | Confirmed source gap: `app/standups/[orgId].tsx` still uses iOS-only `Alert.prompt`, followed by a project alert that truncates the available projects to eight. Replace with a proper name/project flow and verify create/cancel/error behavior. |
| Recurring task details | The Android recurrence section has its own older reminder/history layout. Compare it with the current iOS task editor using synthetic recurring tasks; do not change live reminders to test it. The audit's missing `TaskReminderRows` export does not establish a current crash: the Android task sheet does not import that export. |
| Chat, Notes, Journal, automation history | Still need a focused keyboard, loading/error, long-content and large-text review. The attempted Journal capture remained on Automations, so it is not Journal evidence. Automations' attention/history list also needs a settled scroll/refresh check. |
| Profile editing, Organizations, Goals, Activity, Computer | Normal dark-state layouts inspected without the earlier edge-to-edge task-list defect. This is not acceptance of every secondary action or state. |
| Android audit tooling | It still labels 25 shared modules as blanking routes even though Metro maps SwiftUI imports to the working compatibility layer. Update the checker to distinguish shim coverage from missing platform components before using its count as a release metric. |

Mobile type checking and the contrast test pass. Full mobile lint reports zero errors and 104 warnings; the existing Android audit remains failing as described above. This is an incremental polish pass, not an app-wide parity sign-off.

## Percentage rows at accessibility sizes

A native usage-sheet test found all expected labels and passed, but its largest-text screenshots showed “Claude” wrapping one letter onto a new line and the title truncated beside Refresh. Presence and tappability assertions do not prove a readable layout. Switch label/value rows to a vertical arrangement at accessibility sizes, give the sheet a large detent, and keep the header action compact. Inspect both the initial viewport and a scrolled screenshot before treating a native interaction pass as visual approval.

## Chat keyboard offsets

The 21 November PR #632 screenshots showed accessibility-size draft glyphs touching
the image above and model picker below, despite passing Send-above-keyboard checks.
Protect the editor's natural vertical size and reduce its visible line budget as
Dynamic Type grows, keeping longer text scrollable. Check attachment/editor/control
frames separately in the native fixture and inspect the pixels; a tappable Send
button alone does not establish that the draft is readable. The failing visual
evidence is retained in run 44879987101's `code-keyboard-ios` artifact.

The follow-up run 44884936870 separated the draft correctly but pushed the vertical
menu stack into the header. Include floating controls in the geometry assertions,
and make the fixture supply the same unwrapped menu children as the real screen.
On a phone with the keyboard open, place those controls in a row and reserve image
height by reducing the editor's visible lines; keep its text and focus intact.

The 30 October iPhone report reproduced Send underneath the prediction strip on an empty Code conversation. `CodeEmptyState` contributed its mark, tip and large bottom padding to the containing ZStack's minimum height, preventing SwiftUI from shrinking the chat above the keyboard. Render that decoration with `Overlay` so it cannot size the composer container. The [native regression](../apps/mobile/scripts/code-empty-preview/CodeKeyboardUITests.swift) failed before the fix: Send ended at 565.7 points while the prediction strip began at 539. Afterward it ended at 527.7 and an actual tap submitted the local message. UIKit's keyboard accessibility frame excludes the prediction strip, so testing only against that frame would have accepted the overlap. Include empty Main/worktrees as well as populated conversations, long drafts, larger text and both themes before releasing chat layout changes or an OTA. Keep scroll dismissal as an interaction to test, never a prerequisite for reaching Send.

Code's iOS and Android chat surfaces own separate keyboard state. When changing empty-state visibility, update and exercise both platform files: tips must disappear with the software keyboard, return after dismissal, and leave the draft and Send usable. The first Android run had an incomplete draft after rapid whole-string ADB input. The runner now paces words and verifies the exact text before dismissal, so incomplete input cannot be mistaken for draft loss during dismissal.

The 24 October Lucid invocation preview exposed the DM composer behind the iOS software keyboard, but its opaque header differed from production. Adding `useHeaderHeight` fixed that fixture and introduced a header-sized gap in the real chat, whose transparent header overlays a full-window screen. The 25 October correction removes that offset and gives the fixture the production `LARGE_TITLE_SCREEN_OPTIONS`. Choose an offset from the screen's actual origin; a header's existence does not mean it displaces the screen. The regression reproduced 171 points between Send and the keyboard's accessibility frame before the fix and 55 afterward; iOS excludes the prediction strip from that frame, while the inspected screenshot shows the composer's normal six-point bottom spacing. Check pixels as well as frames, and verify type, suggestion, send and clear with the software keyboard visible.

The 28 October composer-overlap report exposed a conversation-switch race: React Native retains the shown keyboard metrics until `keyboardDidHide`, but the newly mounted chat listened only to `will` events. Mounting after `willHide` therefore kept the bar clearance removed after dismissal. Observe completion events as well as animation events. The hook regression fails with the old listeners and passes with both sets; the isolated chat-switch preview also checks Send against a placeholder using the real bar geometry. Include bottom navigation in keyboard fixtures, since a preview without it cannot expose this overlap. This establishes a cause of the overlap, not every possible trigger on the reporting phone.

## Separate message content from Lucid's state

The 25 October chat review found that request text, “Lucid · for …”, a waiting explanation and Stop inside one bubble looked like an assistant answer. Keep the human request in its normal outgoing bubble, with the run state, explanation and controls below it. Give the actual answer its own incoming bubble and a separate Lucid author label. A source-link action also belongs outside the answer text. Preserve specific server explanations for errors, routing and private follow-ups when shortening generic status copy. See the [chat status captures](design-references/lucidity-ui.md) and `testChatStatusHierarchy`, which checks that the state is below the message in both appearances; inspect the screenshots as well as the measured frames.

In the same review, an explicit 23-point line height on the 17-point chat text clipped the answer's last line at accessibility-large, even though its accessible label contained the full answer. Using the font's natural line metrics restored the final sentence in both appearances. A successful label lookup does not prove complete rendering; inspect the end of long text after scrolling.

Apply that hierarchy to the actual task Activity surface as well as the focused
comment destination. The full sheet uses native SwiftUI/Compose rows, while the
focused thread embeds React Native; checking only one leaves the other unchanged.
Show Lucid as the reply's speaker and the invoking person as secondary attribution.
Do not leave the Lucid label wired to the invoking person's profile. Request state
belongs below the human comment, and the answer belongs in its own Activity row.
SwiftUI list text can also truncate a waiting explanation at accessibility sizes
while its accessibility label still contains the full sentence. Clear inherited
line limits and allow the text's ideal vertical size; inspect the visible ending.

The owner found Lucid's full 20-point head mark too prominent beside comment authors. Match the visual size of the neighboring avatar symbol, not just its outer frame: the corrected mark is 16 points inside the existing 20-point iOS slot.

## Continue typing after a completed mention

The 24 October follow-up preview exposed an Android chat button that appeared in
the accessibility tree but did not navigate. Wrapping the whole interactive
bubble in a native long-press `MenuView` intercepted taps on its Lucid actions.
Keep interactive controls outside that wrapper on Android. The revised chat puts
Lucid's controls below the message; bubbles containing an explicit reply link
still bypass the wrapper, with separate Reply/Report actions. The corrected preview
opened the production private editor. Also distinguish a menu's visible text label
from its separately accessible button: the first matching label is not always the
tap target. The [follow-up runner](../apps/mobile/scripts/lucid-preview/android-followup-check.py)
prioritizes clickable controls when labels match.

The Android comment editor replaced `@lu` with `@lucid ` but retained the old native caret position. Continued typing produced `@lusummarize thiscid `, so the apparent successful selection did not produce a valid mention. Separate binding and selection writes also raced during a later check. Use the field's native `setText` method, which updates text and the end selection together, then restore focus when it resolves. Native verification must wait for the inserted mention and type more text, not merely assert that the suggestion disappeared. The Lucid preview verified `@lucid summarize this` with the Android software keyboard after this correction.

The same review found an accessible but visually blank Post comment button. The task sheet's Text wrapper explicitly applies the surface foreground, overriding Compose Button's inherited content color. Pass the action's `onPrimary` color to its child text, with the disabled foreground when unavailable. Checking the accessibility label alone missed white text on a white fill; inspect the native screenshot too. At 1.4 text scale, Cancel also touched the adjacent action because its shared wrapper removes horizontal padding. Restore padding on that editor action; both appearances then kept the labels visibly separated with the keyboard open.

Video attachment code review on 25 October found that a shared thumbnail wrapper gave
ordinary photos a disabled “Play attached video” button label. Make the role and label
conditional on the media actually being playable. On iOS, a thumbnail tap gesture also
needs an explicit accessible Play control. These were code-review corrections; native
screen-reader and full composer validation remain pending in task #521.

The 25 October archive-toast review found that a 44-point frame on a SwiftUI Button with an icon-only label still exposed only the roughly 20-point symbol as its accessible target. Put the frame and rectangular content shape on the Image inside the Button label. Verify the resulting native accessibility frames and tap both actions; the corrected Undo and settings controls each measured 44 × 44 points.

The 28 October conversation-overview preview caught the same issue in a navigation-bar button: a 44-point Button frame exposed a 16-point glyph. Apply that label sizing to header and sheet-close actions too. The [overview native test](../apps/mobile/scripts/worktree-overview-preview/OverviewUITests.swift) checks the header target before opening the sheet.

The subsequent phone review found that the custom overview button's 44-point label made the navigation bar's outer glass oval: UIKit adds horizontal padding around a custom header view. For a simple header icon, use a native symbol bar item so UIKit owns its glass and touch geometry. On iOS 26.5 the revised information item draws a 44-point circle but exposes a 36-point accessibility frame. The native test now verifies actual taps 21 points from the center in all four directions, in addition to square accessibility geometry and inspected dark/light captures. A square child frame alone does not prove circular outer chrome, and an accessibility frame alone does not establish a native bar item's full touch area.

When the owner then requested a smaller “i”, symbol sizing needed a custom label. Give that label a 44-point frame/content shape and an explicitly circular glass effect, and set the header item's `hidesSharedBackground` so UIKit does not add a second oval around it. Preserve the touch target independently of the 17-point symbol. Native accessibility coordinates can include floating-point rounding such as 43.99999999999999; use a small tolerance for frame measurements and retain the edge-tap checks.

## Summary updates in a half-height sheet

The 28 October phone report found the overview appearing idle until its latest summary arrived. Its progress row followed the saved summary, so a long summary could put the indicator below the visible part of the sheet. Keep loading/generation feedback in the fixed header, with the updated timestamp occupying that row when ready. The overview native fixture now uses a long saved summary, verifies visible feedback before scrolling and after scrolling, and exercises an update completing while the sheet stays open. A short fixture and a screenshot named “updating” did not establish that the feedback was actually visible.

## Android chat clipping after sending

The 25 October Android review found a sent message missing from both pixels and the accessibility tree after the keyboard resized the list. Its request status remained visible. Native MenuView hosts inside FlatList lost their message view when Android detached clipped children. Disabling `removeClippedSubviews` restored the bubble while retaining FlatList virtualization. The same native send sequence failed without the flag and passed with it. Capture the composer with the keyboard before Send, then separately verify the persisted message after Send; a screenshot name is not evidence that the keyboard was visible.

## Android attachment menu triggers

The compact card looked correct, but tapping its accessible three-dot label did not open the menu inside the transcript's Pressable. The community MenuView nests its trigger in a native host; the outer React Native responder intercepted the tap. Keep a real React Native Pressable beside the menu's same-sized anchor and call its Android `show()` handle. Verify actual menu selection and callbacks, not merely the presence of an accessible button. The native attachment preview exercises details, Open, Share and Notes routing with explicit sample actions.

## Keep attachment loading inside the card's existing space

The 25 October phone report found already-loaded attachments flashing “Looking in iCloud” while scrolling, with the transcript bouncing as that extra row appeared and disappeared. The preview effect depended on the receipt object's identity, so reconstructed history receipts restarted the native lookup and released the previous thumbnail. Key preview ownership by the file's content identity, path and size; share in-flight work and briefly retain offscreen snapshots with bounded count, bytes and lifetime. Invalidate on vault account changes and release late results. Loading, opening and unavailable states now use the existing one-line metadata slot and thumbnail area; full errors and retry live in a native alert. Measure the following message's position across these transitions and remounts, not only the settled card. Explicit detail expansion and text-size changes can still resize the card.

## Hardware Return and composer focus, 26 October 2026

The physical iPad confirmed that Shift+Enter inserted a newline but immediately blurred the composer, despite the standalone simulator passing. UIKit `becomeFirstResponder()` did not keep Expo's SwiftUI focus manager in sync. Restore focus through the field's own `focus()` API after Return processing, and test with a two-way focus manager like the production field. Verify continued typing after each modified Return, not only the resulting newline or cursor position. Physical-keyboard confirmation remains necessary after the probe and native build pass.

## Recovery lists with dozens of items

The 25 October archive review found that separate native List children for title,
branch and action became three rows per worktree. A single-item fixture hid the
problem. Group each worktree into one HStack with a title/branch VStack and a
44-point restore icon, and put the searchable collection behind one Settings row.
The first phone capture still spent too much space on an explanatory summary card;
a section heading and header Refresh action let eight complete rows fit above the
bottom bar. Validate with dozens of items and repeated titles, including search by
branch and restoring exactly one result. The archive preview now uses 60 items.

## Keep task controls and agent tools in step

The 26 October task-sheet audit found assignee, parent and clear-field controls working in the app while MCP lacked their inputs. The task detail formatter also discarded metadata already returned by the API. Audit each control through its write payload and readback, including null clears and secondary actions such as goal links, suggestions and ordering. Preserve the complete API task object beside the readable MCP summary so future metadata does not disappear in formatting. The [task-sheet mapping](task-mcp-parity.md) records the coverage, and the MCP transport tests exercise both populated values and clears.

## Keep assistant answers separate from shared discussion

The 26 October privacy review found that styling an agent reply differently did not make it private: completion inserted an ordinary shared message or comment. Store requester-only answers separately, scope status metadata to the requester, and check realtime frames, inbox previews, receipts and notifications as well as the detail endpoint. Sharing needs its own editable preview and explicit post action. Already-published content remains shared history; hiding a new control cannot retract it.


## Constrain native status banners at larger text sizes

The 28 October update-banner preview found that a SwiftUI Host matching content in both axes let a long failure message grow beyond the screen at accessibility text sizes. Give the Host the available React Native width and match only its vertical content size, so native text can wrap. Inspect both the longest failure message and progress text at large sizes, while the main daemon is offline. The isolated update preview verifies those states without a live account or computer. Changing simulator appearance alone did not override the app's dark default; switch the preview's native appearance explicitly before claiming light-mode coverage.

## Keep idle sends in chat throughout startup

The 27 October report brought back the queue flash fixed in September. The earlier fix hid the queue for 300 ms but still hid the prompt from the transcript until processing began, so slower startup exposed the same jump. Choose placement when submitting, retain it through history refresh and reconnect, and keep delivery state separate. Explicitly held work still belongs in the queue. The queue and history regressions cover a minute-long startup and rapid follow-ups; native visual confirmation remains pending.

## Size ambient effects from their container

The same day's aurora review found that stretching a width-sized disc vertically filled a landscape iPad but faded halfway down an iPhone. Measure the chat container and calculate vertical scale and position from its height, keeping horizontal coverage tied to width. A native iOS geometry fixture checked phone portrait, tablet portrait and tablet landscape proportions in both appearances; the revised columns fade around 70% without a mask. Android, physical devices and the full Code screen were not exercised in this check.

## Check keyboard buttons and dismissal gestures separately

The 28 October Messages check found that the iPad system Hide keyboard button
already worked, while dragging downward through the transcript did not. Code's
SwiftUI scroll view enables interactive dismissal; the Messages FlatList had no
keyboard dismissal mode. Enable the native scroll-view behavior and verify an
actual drag across the keyboard boundary, draft preservation and reopening.
`testMessageDragDismissal` fails before the change and passes afterward on iPad.
Do not describe that as reproducing or fixing a reported system-button failure;
`testMessageKeyboardDismissAndResumeOnIPad` separately covers that button in both
orientations and appearances, and passed before the gesture change.

## Change text size while the screen stays open

The 27 October iOS chat check passed at the default size and on a cold launch at
accessibility-large, but changing Dynamic Type with the thread open enlarged text
inside its old measurements. Both incoming and outgoing messages clipped. Recreate
the bubble's native subtree when `useWindowDimensions().fontScale` changes, while
keeping the list's message keys stable. The same live change then expanded the
short message from 22 to 142 points high and the multiline message from 89 to 427;
scrolling and returning to the default size also passed. Check screenshots as well
as accessibility text: the old tree exposed complete labels despite clipped pixels.

## Keep verification errors beside verification

The 27 October deletion preview placed an incorrect-code error below the permanent
deletion disclosure, at the bottom of the screen while verification controls were
at the top. During verification, render the error immediately after that section;
keep request failures beside the final confirmation action. Native error-state
checks must inspect where the explanation appears, not only whether it exists.


## Android fallback controls need interaction checks

The 29 October recall check found that the Android overview dismissed its modal
on the initial hidden render and again when visibility changed. The bottom-sheet
library could remain in a closing state, preventing the first or next presentation.
Pair each `present()` with one cleanup; do nothing for an already hidden sheet.
Verify opening a topic's original, returning, reopening the sheet and opening a
decision's original. A one-time presentation check misses the return-navigation bug.

The 28 October audit found that exporting a SwiftUI fallback was not enough: menu-style
pickers rendered as cramped segmented rows, and long action sheets did not scroll.
Check the requested style, disabled behavior and the last option with a realistic
number of items and larger text. Classify fallback usage separately from missing
exports; a module without an Android twin is not automatically a broken screen.

The 28 October assignment-card check also reproduced touch interception on an
Android Open task link inside a message MenuView. Treat task/comment links as
interactive descendants too: render them outside the native menu and keep a
direct report action. Verify both the fetched task and the report message ID.


## Reserve navigation space when moving conversations into tabs

A conversation above the root stack never saw the tab bar. Moving it into Messages
makes the bar visible, but also puts it inside a safe-area context with bottom zero.
Pass `useRNBarReserve()` into the RN footer so both the bar and the real home-indicator
inset are reserved. Keep keyboard avoidance with the existing parent, and keep the
work-status accessory out of the composer's space. Check the actual bar with typing,
dismissal, tab switching and back navigation; a standalone chat preview cannot
establish that the composer clears navigation. Test the router's generated paths
too so existing conversation links keep their destination and a list to return to.

## Trace a conversation picker through execution

The 28 October worktree report exposed a picker scoped only to the global `code`
role. Editing effort in one worktree updated every label and every same-provider
worktree's next execution. A correct label alone is insufficient: pass the selected
conversation to the mutation, persist choices by conversation and provider, and
capture actual executor inputs for two worktrees and Main. Check a retained
provider after changing shared defaults too. A stale read or late save must retain
its original account, computer and conversation key. Older computers must require
an update instead of silently falling back to the global settings write.

The 5 December model-picker review found the composer discovering models with
the worktree and retained session while the sheet still queried the default
provider account. That could show the wrong models or block choices for a routed
account. Share the same catalog key and request context between the two surfaces,
including the retained session. When changing effort with a slider, preview
locally and send one scoped settings write on release.

When both model reads fail during a disconnect, show one short connection
notice in the picker. Model reads have no saved assistant reply to recover.
Report a model-specific load error if a read fails while online, and keep
uncertain settings writes separate from interrupted turns.

## Leave room for the empty-state mark on phones

The 29 October Code preview showed the centered head on iPad but hid it on a normal-sized iPhone. The rule for hiding it in short spaces reserved the mark's entire height below its center, although only half extends below it. Account for half the mark and the desired gap when comparing its center to the tip. Check the phone with its stacked floating controls as well as the tablet's side controls; both reduce the available space differently. The [empty-chat fixture](../apps/mobile/scripts/code-empty-preview/README.md) exercises the production surface with both arrangements.

## Keep Live Activity preview evidence separate from delivery evidence

The coding-activity fixture on 29 October created a real local ActivityKit activity and rendered the production card in a SwiftUI host. That established packaging and sample creation, not APNs delivery while locked. Simulator menu automation timed out before Lock Screen inspection. Record the exact surface inspected and retain a physical-device gate for background pushes. The compact card shows two rows, or one at larger text sizes, with an overflow count; three stacked title/subtitle rows would consume the system's limited Lock Screen height. Larger-text visual acceptance remains pending in the [activity checkpoint](coding-live-activities.md).

The follow-up used idb's Lock button on the existing iPad to reach the actual Lock Screen. Normal and accessibility-large captures confirmed the two-row and one-row layouts, and the stale date changed the header to Updates paused. Accept the fixture's named system permission before capturing evidence; a host preview still cannot establish system presentation or remote delivery. Preserve the existing app installation and restore simulator preferences after testing.

## Size progress controls through their labels

The 29 October coding-progress preview found the same small-target issue on text buttons: a 44-point frame on the SwiftUI Button still exposed a 20-point label. Apply the minimum height to the custom Text label. The corrected Check again and Stop controls measured 44 points at accessibility-large; both actions and the Keep running confirmation path were exercised. Use semantic text styles for the notice so its explanation scales with Dynamic Type. Inspect the scrolled end as well as the accessibility labels.

## Inspect the system share panel before diagnosing presentation

The 29 October task-share test reported no Copy button even though the native share panel was visible. iOS 26.5 exposed Copy as a collection cell inside its remote share view. Inspect both the screenshot and accessibility hierarchy, select the actual element, then verify the copied URL as well as dismissal. Native SwiftUI ShareLink now covers the task header and comment menus; the fixture checks both appearances and the exact focused-comment destination.

## Keep provider identity when shortening attribution

The 29 October comment refinement moves model and client strings into the menu while keeping the person and provider mark visible. Apply that pairing to linked-comment views too: their old monogram would hide the provider once the longer attribution text was removed. Keep explicit provider metadata as the source for the mark; an unknown provider keeps the neutral AI symbol even when a model or client is known.

## Separate menu information from menu actions

The 29 October follow-up found that four disabled attribution rows still competed visually with Share and Report. Render that metadata as the SwiftUI menu section title, which uses the system's smaller information style, or a small Compose text block above the actions. Verify the actual popup: native menu labels do not necessarily retain arbitrary view font styling. Keep relative timestamps beside the author so secondary metadata does not consume another comment row.

## Keep compact lifecycle toasts short

In task #548's native worktree preview, a title plus the full waiting explanation
truncated before the user could understand the status. Use a short status in the
existing compact toast and offer Details for the worktree name and explanation.
Keep the full reason in the chat notice as well. Verify both the transition and
its action: archive Undo must restore the same worker, while deletion must not
inherit an Undo action from an earlier archive receipt. The isolated
`scripts/worktree-lifecycle-preview` drives the production hook, toast and FAB.


The 29 October recall integration review found that component fixtures missed the Android icon on the Settings entry and the new routes in Fast AI's navigation catalog. Run `check-android` and the route-catalog tests when adding screens or entry points, alongside native component checks. A source viewer requiring account, computer and revision parameters belongs in `NOT_PLACES` with that reason; it cannot be opened as a generic destination.

## Label the interactive root of a composite SwiftUI button

The 30 October task timeline review found that putting an accessibility label on
an inline comment button's inner VStack propagated the label to both child texts.
The resulting button exposed a duplicated label and could not be found by its
intended name. Put the accessibility label on the Button itself and verify the native
accessibility tree alongside the screenshot. For timeline badges, keep the rail
behind the circular icon while retaining a separate 44-point touch target; putting
line segments outside that target creates visible gaps around the icon.

## Count list margins before adding card padding

The 30 October task timeline feedback identified comments and the description as
too narrow. An inset-grouped List already reserves outer margins; adding 16-point
row insets and then a padded card shrank the reading area again. Timeline cards
should use zero horizontal row insets and retain their internal text padding.
Keep unrelated description styling intact when changing comments: its original
native row was restored instead of adding another bordered, padded container.

## Float glass controls over the content they should reveal

The 30 October task-sheet feedback found that the glass comment entry sat in a
separate footer below the list, so scrolling content could not pass behind it.
Place floating controls in the scroll container’s overlay and reserve clearance
at the end of the scrollable content. Keep the overlay backing transparent and
stack temporary undo controls above the entry so their touch targets do not overlap.

The 23 November iPhone correction caught the same regression after the entry
became an icon: it had moved outside the scrolling ZStack into a sibling footer.
Keep the icon in the overlay at the leading edge, with its clearance inside the
List. Preserve the Activity-heading scroll trigger so the shortcut remains
available while reading the timeline. The task preview's `testTaskFooterIcons`
now checks left alignment, the list extending behind the button, and stable
button height while scrolling further. Those revised native assertions still
need running on an iOS development client; type checks do not prove geometry.

## Allow clearance for custom corners inside grouped lists

The 30 October follow-up showed clipped action buttons and a distorted bottom
border on the final comment. Transparent row backgrounds do not remove the
inset-grouped section’s rounded clipping boundary. Give custom button surfaces
a small inset inside that boundary and leave bottom clearance under the final
comment; preserve the timeline’s horizontal reading width. Review the first
and last rows as well as cards in the middle of a section.

## Test independent provider arrival times

The 30 October usage-sheet review found that a shared loading state ended as soon as any provider returned data. Equal-delay mocks concealed the partial reveal. Drive Fast AI, Claude and Codex with different delays, including one beyond the fallback deadline. Check that early results stay hidden until the remaining requests settle or six seconds pass, then confirm late results fill in without hiding visible readings. Keep cached readings available during background refresh.

## Test attachment taps with a writable composer

The 30 October attachment review found that the transcript's SwiftUI tap gesture also revealed and focused the composer when a React Native attachment opened. A read-only preview hid that conflict. Use a writable transcript, scroll until the composer hides, and delay the file action. Verify both that Open starts and that the composer stays hidden, including repeat taps during loading and menu actions. A gesture fix that merely blocks Open can falsely pass the visibility check. Confirm ordinary text taps still reveal the composer, and fully relaunch after changing native gesture wrappers.

## Keep keyboard positioning native with a SwiftUI composer

The 30 October Messages review found a composer floating above a partially dismissed keyboard. Its SwiftUI field lived inside an RN absolute footer and KeyboardAvoidingView. Put the composer directly in the bottom-aligned SwiftUI layout so native keyboard avoidance owns its position; bridge the transcript separately. Include blank composer padding in the field's focus target while keeping Send, reply and voice controls independent. Verify intermediate software-keyboard frames, draft retention and navigation clearance. A swipe starting on a message can open its long-press menu and dismiss the keyboard, which does not verify interactive scroll dismissal.

## Size dashboard cards from their container

The 30 October shelf review found that GitHub's graph derived its width from the window, which is too wide when several cards share that window. Pass the tile's geometry to card content and check dense graphs alongside editable cards. Keep tile keys flat and stable when changing row counts so rotation does not discard an open editor. Check live system text-size changes as well as a fresh launch: React Native action labels can retain stale measurements, so recreate the label, rather than its stateful card, when the font scale changes.


## Keep transient composer status out of its geometry

The 8 November desktop review found that adding and removing the loading/follow-up footnote moved the input. Keep a fixed status slot, even when empty. A floating input also needs measured end clearance as drafts, selection attachments and approval controls change height. Let the transcript fill the panel behind the input, keep its outer backing transparent, and make overflowing approval/queue controls scroll independently. Check idle/loading/running/read-only transitions without moving the input, the final message at the bottom, reading older messages during new arrivals, and long drafts with the terminal open at minimum window size and 130% zoom.

The 11 November screenshot review found the same jump from an extra thumbnail row. Fit image chips into the existing toolbar height and scroll them horizontally. Measure one and six attachments against the empty composer at normal and 130% zoom; verify that Send stays reachable, keyboard focus scrolls the last removal control into view, and removing a chip returns focus to the draft. Simulate desktop zoom with a smaller CSS viewport and increased device scale; applying body zoom stretches viewport-height containers below the window and does not reproduce Electron zoom.

The 4 December desktop screenshot showed a dropped filename wrapping inside its inline chip. A character cap alone leaves wide letters able to overflow a narrow composer. Allow the filename flex item to shrink and ellipsize while its icon and remove button retain their size. Exercise the real drop path with a long name, then narrow the composer and check that the row stays one line and the full name remains available.

## Verify transparent desktop windows with native captures

The 9 November review found old sidebar selections and dismissed banner text persisting in the frosted Mac sidebar. Chromium screenshots showed the correct DOM while native window captures revealed the stale pixels. Create the Mac window with transparency enabled before applying vibrancy; changing its background alpha after creation is insufficient. Check repeated repository switches, error dismissal, window resizing and Reduce Transparency with native captures. Keep file errors in their tabs and global notices outside the layout flow so neither moves the navigation. Background history refresh must also preserve loaded content and composer availability.

## Preserve drafts across desktop modes

The 11 November desktop mode review extends draft retention across Code, Tasks
and Notes. Keep Code mounted while hidden, but scope its global shortcuts to the
visible mode. Persist personal drafts by account and vault, preserve the original
version for conflict checks, and include drafts whose files were deleted in the
recovery browser after restart. A switch-away/back test alone misses that last
case; the `test:personal` fixture deletes a temporary note before reloading.

## Wait for the renderer before a development restart

The 11 November hot-reload check caught a second main-process rebuild requesting
closure before React subscribed to `prepareClose`. The new window then waited
for a draft acknowledgement it could never receive. Defer development closure
until the renderer's initial connection request. Keep the normal app origin when
proxying Vite assets so local drafts and preferences survive development mode.
The isolated Electron check exercised CSS/React updates without page reload,
successive main-process restarts, retained local storage and the IPC bridge.

## Keep file browsing independent of Git latency

The 9 November file-loading review found that the desktop cleared its tree on every repository switch and waited for Git status before showing files. Keep a bounded cache scoped to the account, computer and repository, render cached content on the first frame, and refresh files and Git independently. Test with deliberately unequal response times and failed Git requests. Reopening an image should reuse its bytes while preserving a way to refresh external changes. Coalesce overlapping reads, retain unsaved drafts and reject late responses from a previous repository or account.


## Distinguish viewing from a lost connection

The 10 November desktop investigation found a composer hint derived only from `writable`. That flag is also false when the socket disconnects, so a network interruption displayed “Use on this device” without evidence that another device held control. Derive the notice from connection, compatibility, control and checkout state separately. The [workbench regressions](../apps/desktop/src/workbench.test.ts) cover each connection state and verify that a slow background history refresh leaves a loaded composer available. The [browser check](../apps/desktop/scripts/composer-check.mjs) also types during delayed history, checks the actual Send button and measures composer position when the notice appears at normal and 130% zoom. These isolated fixtures do not establish the cause of the reported disabled Send button and composer movement in the installed app.

## Keep recovery controls independent of background reads

The 10 November mobile summary report exposed a retry button that disappeared during every three-second poll because its callback was conditional on `isFetching`. Keep the recovery action mounted while reads are in flight, guard duplicate taps inside the handler, and stop interval polling after generation or transport errors. Resume progress polling when an explicit retry is accepted. The overview hook regression exercises delayed reads and repeat failures with the real query cache; it does not establish native-device visual acceptance.

## Measure circular targets in the presented sheet

The 10 November task-footer check measured a declared 44-point circle at 42.25 points in the iPhone's medium sheet. Use 48-point footer circles and check their actual accessibility frames, along with right alignment, read-only actions and comment-keyboard transitions. A source-level frame size alone does not verify the presented touch target.

## Check selected controls under real pointer hover

The 11 November desktop review found that the shared button hover rule replaced a selected mode's violet background while leaving its dark text. Programmatic clicks did not expose the hover state. Keep the selected hover rule more specific than shared button rules, and move the browser pointer over each selected mode to verify its computed foreground and background at normal and 130% zoom.

## Restore focus when dialogs unmount

The 11 November More-menu check found that closing Settings left keyboard focus on the document. Removing an open dialog did not restore its opener. Capture the focused element before showing a modal, close it during cleanup and restore focus to the connected opener. Exercise opening the dropdown, selecting an action and closing its dialog entirely from the keyboard.

A saved conversation preview makes the live transcript inert. Remove the preview before restoring focus to the transcript. Restoring a selection inside a different editable field can move focus back to that field. Open and dismiss Find from both the transcript and composer to check the two focus paths.

The interrupted-work review on the same day exposed a separate shared-modal gap: only forms supplied body padding, leaving explanations, errors and disclosures against the dialog edge. Give the shared modal a padded body and remove duplicate form insets. List-style pickers may keep their own row gutters. Check loading/error content, expanded evidence and the final action at normal and enlarged zoom, not just a form-only dialog.

React's `autoFocus` can run while a dialog is still hidden. For Quick Open, focus the intended input after `showModal()`, and refocus it when the shortcut is invoked again. Verify immediate typing, repeated invocation and Escape focus restoration without clicking the input.

Backdrop dismissal must check both where the pointer press starts and where the click ends. A dialog's own padding is not backdrop, and dragging from its contents onto the backdrop must not close it. Exercise actual pointer input and verify that dismissal returns focus to the opener.

Keep a picker dialog mounted when switching steps so Back and Escape can restore the earlier search. Test a delayed handle lookup against a newer query, and keep group creation reachable while the contacts list scrolls at enlarged zoom.

## Route desktop shortcuts through native menus

Electron's `close` menu role binds ⌘W to the window, which reached Lucidity's quit path. Define Close Tab explicitly in the native menu and route it to the active view. Keep dialog dismissal ahead of workspace actions and retain unsaved buffers when closing files. Test both renderer key input and actual native menu actions in Electron; a browser-only check cannot detect a conflicting native menu role. Scope Save and Search to the visible Code, Tasks or Notes mode.

## Distinguish an active turn from a waiting queue

The 11 November desktop composer review found that the projected `running` status also covers a queue waiting for its first turn. Using that status for Stop exposed a control with no running target. Project the active turn explicitly and test waiting-only, active and completed states. Keep the send arrow in all three states. Queue editing must retrieve the original attachments before withdrawing the message; history's text-only projection is insufficient.

The subsequent queue-flash report showed the other side of that distinction: an idle send was rendered in Up next until its first running frame. Preserve its local chat placement through acceptance, queued startup frames and stale history, while retaining the daemon's actual execution state. An explicit hold overrides that placement. Browser checks must observe intermediate queue mounts while acceptance and startup are delayed, rather than checking only the final chat.

## Fit full-page settings at app zoom

The 11 November settings check found that a full-page dialog sized with `100vw` and `100vh` exceeded the window at 130% zoom. Fixed positioning with all four insets and automatic dimensions kept its scroll area inside the window. The desktop `test:personal` check measures those bounds, verifies DM Sans and code-font separation, and checks returning focus and preserving drafts after Settings closes. Keep underlying work mounted, and prevent its Save shortcut from running while Settings has focus.

The shared-settings check also produced native dialog `cancel` events with `cancelable: false`. Opening a discard confirmation from that event closed the settings page underneath it despite `preventDefault()`, and a subsequent Escape cancelled both nested dialogs. Intercept Escape in each dialog before the native close action, stopping propagation and closing only that dialog. Verify both cancelling the discard and retaining the typed draft.

The 28 November Memory check found its idle sentence wrapping at 130% native zoom even though the popover itself fit. The standard popover width fits the sentence and holds the panel steady while checking. Measure the rendered text as well as the panel bounds when copy is meant to stay on one line. After resizing the test window, confirm the renderer has focus before testing Tab dismissal. An unfocused renderer can change `activeElement` without delivering a blur event.

## Preserve worktree lifecycle state in desktop views

The 11 November aurora review found that desktop discarded worker creation/setup states and durable archive operations when projecting daemon snapshots. Carry those fields through to the selected conversation. A waiting archive receipt is not an active archive, and a queued prompt is not an executing turn. Keep partial snapshots from clearing lifecycle state, but clear the glow on failure, completion, or navigation. Setup must publish when its running flag is added or cleared, so both success and failure reach connected apps. Animate the decorative columns with transforms and opacity, without React updates per frame; pause hidden views and honor Reduced Motion.

## Keep chat history outside the typing render path

The 12 November production-renderer investigation found that draft updates reparsed every historical Markdown message and recreated inline link components. Memoize message Markdown by text and keep its renderer components stable across updates, including fresh objects received over IPC. Compare the same typing workload with short and long histories, and verify existing message links retain their DOM identity through typing and a completed workspace refresh. A faster JavaScript benchmark does not establish smooth scrolling: measure frame delivery separately in the app and a minimal native window.

Saved Find scans can stop at different points under the time budget. When reversing direction, use the selected turn as the cursor. Exercise both directions with different batch sizes and wrap from the oldest saved match back to the loaded transcript.

The 12 November turn-timer review found both chat clients starting their clocks when the activity view mounted. Leaving and reopening a conversation reset the duration, and restored completed replies lost it. Derive duration from daemon timestamps saved with the turn, excluding queued time, and freeze it at the terminal event. View timers should only refresh the display. The [shared timing tests](../packages/shared/src/turnTiming.test.ts), [mobile remount test](../apps/mobile/hooks/useElapsedSeconds.test.ts), and [desktop history tests](../apps/desktop/src/conversation.test.ts) cover reopening, replay, compaction and completion. Legacy history without timestamps has no reliable duration; do not manufacture one from when the user opens it.

## Bound desktop capture checks and render a Windows window

On 13 November, the packaged Windows app answered renderer and IPC checks while its hidden test window left `Page.captureScreenshot` pending indefinitely. A visible isolated test window captured successfully through both SSH and an interactive scheduled task. Show the Windows smoke window, bound DevTools connection/command waits and local HTTP requests, and retain logs on failure. A responsive DOM does not prove screenshot capture completed; keep both assertions. These functional captures do not establish interactive frame pacing.

## Keep social chat history and unread state tied to visibility

The 20 November Lucid feedback review found request failures rendered at the
opposite edge of their outgoing message, with no visible working state. Keep
progress, failure and Stop attached below their exact source message. Distinguish
queued, working and input-required states, preserve specific server explanations,
and use user-facing words such as reply instead of run or turn. Reuse the
visibility-aware, reduced-motion thinking orb without per-frame React updates.
Native checks must wait for the exact message's transition and inspect both
working and failure states above the composer at enlarged zoom.

The 19 November desktop Chat review caught history loading that doubled the browser's scroll adjustment and jumped toward the latest messages. Preserve both scroll height and scroll position before loading an older page, then restore their delta after rendering and disable automatic scroll anchoring for that container. A hidden, unfocused or scrolled-up thread must not clear incoming unread counts. The production-renderer [chat acceptance check](../apps/desktop/scripts/chat-check.mjs) verifies those states alongside account switching, private replies and the retained Code/Tasks drafts. Check the real toolbar and composer at narrow widths and enlarged app zoom; a correct split view alone does not prove the entire window fits. Use native Electron zoom for the final check; CSS body zoom does not change viewport units the same way. The [native keyboard fixture](../apps/desktop/scripts/keyboard-fixture.mjs) checks the production preload/menu, Chat keyboard input and composer bounds at 100% and 130%.

Seen receipts must acknowledge the exact incoming messages that were visible in the foreground. Check an earlier skipped message after acknowledging a later visible message, with the window scrolled, a dialog covering the thread, or the app in the background. On mobile, check the visible area between the navigation header and the keyboard or floating composer. Exercise receipt retries after scrolling away and keep each group member's unread count independent.

Validate saved group drafts, quotes and send retries against the current membership before showing or sending them. Exercise restarting a closed client after leaving or rejoining on another device, and finish an old quote request after membership changes.

The 21 November onboarding review found a full-window screen collapsing to content height because its ancestor had no explicit height. Use fixed insets for first-run screens outside the workbench, and verify both tall and compact window bounds. The [onboarding browser check](../apps/desktop/scripts/onboarding-check.mjs) checks those bounds alongside local/remote selection and reconnect behavior.

## Resolve the condition, not just the connection

The 19 November desktop notification review found a computer update represented
once per worktree and an Activity read failure that stopped polling. Use stable
issue identity and computer/worktree scope, preserve dismissal through repeated
failures, and require a successful relevant read before clearing a condition.
Reconnection is not evidence that a rejected user action succeeded. Exercise a
failed Activity read alongside an older summary warning: the actionable read
notice must remain reachable without creating another independent portal stack.
The sidebar browser fixture covers these states; it does not establish installed
Electron or physical-device acceptance.

A recovery probe can cover several computer conditions. A later failure of any
covered kind must invalidate all their pending recovery timestamps, including
notices hidden during a brief interruption. Test an update followed by an
offline failure while presence stays online, and the reverse order. Neither
the notices nor their diagnostics should record recovery until a fresh probe
survives the full settling window.

Clearing a shared store does not clear snapshots already held by a mounted
panel. Publish an explicit reset revision and invalidate both displayed and
copyable reports when the computer changes. Check the mounted panel without
reopening or refreshing it, including an old clipboard promise completing after
the switch. Use a fixed clock in the regression so timestamp equality cannot
hide a missing reset signal.

## Keep persistent row controls at the edge and decisions below scrolling content

The 19 November repository-request review found the yellow inbox badge floating inward because invisible hover actions still reserved space after it. Place persistent controls last in the row and keep their position stable when hover actions appear. Approval and decline belong in a separate modal footer so long prompts and short windows cannot push them out of view. The repository request browser fixture checks the resting and hovered badge position, wide/narrow/short-window footer visibility, selection, failed-action retry and opener focus restoration. Its screenshots use synthetic accounts, not live delivery.

In the desktop repository header, let the name use the available width before the account label. Keep the lock beside the visible actions and hide the account text as a unit if it cannot fit on the same line. Check the actual pointer and keyboard focus at narrow width, and retain the full account label in the tooltip.

## Retain attention styling when adding row metadata

The 20 November Main branch-label check caught a new label wrapper dropping the shared worktree-title class, which also carries approval, failure and interruption emphasis. Preserve the existing state hooks when changing label markup. Verify the live state matrix as well as alignment, truncation and keyboard actions; a correct resting screenshot alone misses this regression.

The 18 December Orchestrator glyph overlapped Archive on hover. Give the title and glyph the full row while actions are hidden. Reserve space for visible actions so only the title text truncates. Check idle readability, pointer hit targets and glyph position with short and truncated titles and with Main's Close action.

## Keep task actions reachable without changing navigation

The 20 November Tasks review found Save/Reset and completion below the fold in
short windows at 130% zoom. Put the editor's primary actions outside its scrolling
content, let titles and descriptions grow with their content, and keep a visible
link to failed-action details when the user has scrolled away. When a narrow
layout replaces the list with details, search must reveal and focus the list;
closing details should restore the opening row. Check these paths with native
zoom and keyboard events, not just CSS scaling. The Tasks Electron fixture covers
wide/narrow/short windows, drafts, conflicts, permissions and account switching.
Its optional baseline comparison checks unchanged sidebar markup, computed styles
and bounds; rendered captures remain synthetic-account evidence.

The 15 December desktop Tasks review caught the shared Chat detail width still
capping the Task workspace panel even though the surrounding split expanded.
Measure the rendered panes at a genuinely wide viewport. Also measure the
reading column and a long edited description separately. The pane can grow
while the text keeps a comfortable measure, and the description should scroll
with the document.

The integration review also caught sidebar navigation updating an invisible list
while the previous task remained selected. Every sidebar destination must dismiss
the detail panel; test a project change and Inbox at narrow native zoom, then
reopen the original task to confirm its task and comment drafts survived.

Use the same TaskDetail presentation in Tasks and Chat, including its loading,
error and footer states. A nonmodal panel must restore focus to its opening link
and preserve the conversation while narrow layouts hide it. The Chat task fixture
checks incoming messages while the thread is hidden, reopening drafts, close/search
commands and native wide/narrow/short layouts at 100% and 130% zoom.

## Keep native preview clients compatible with production input

The 20 November mobile release checks opened the keyboard successfully but crashed
when typing because the preview room client lacked the composer's input-activity
method. Keep shared preview clients compatible with the production components they
exercise. A tap-only check does not cover typing: inspect JavaScript errors and the
native UI hierarchy before treating a disappeared keyboard as a geometry failure.
Repair the fixture contract and rerun the unchanged native assertions rather than
relaxing their deadlines or accepting an earlier passing screenshot.

## Preserve navigation context across desktop sidebars

The 20 November profile-sidebar check found that restoring keyboard focus to a
message link could scroll away from newer arrivals when the panel closed. Restore
focus with `preventScroll` and ignore scroll events from a hidden thread. Test
with several messages after the opening link, not only a link at the very bottom.
Profiles and tasks share the same narrow-layout rules; check both with retained
drafts, hidden incoming messages and native close/search commands.

Project links from Chat must select the requested Tasks project, clear stale
search and milestone filters, and reveal the list at narrow zoom. Recheck access
and show an unavailable state if the project disappeared; never fall back to
All tasks or create in Inbox. Keep rows mounted while access refreshes so an
existing task opener can receive focus. The native profile-context fixture
checks read-only projects, lost access, retries and retained task/comment drafts.

When replacing a modal with a sidebar, update acceptance waits to observe that
sidebar closing. Waiting for the removed modal passes immediately and lets the
next click race an unfinished navigation; it does not verify the new surface.
Use browser wheel input for scroll anchoring checks so the component receives the
scroll event before checking its position, rather than assigning `scrollTop`
while background layout effects can still treat the thread as pinned.

## Measure message spacing after delivery changes

The 20 November desktop check found 13 px above a sent one-line prompt and 22 px
below it. The expandable-text wrapper kept its final paragraph's 9 px margin,
which the bubble's direct-child reset did not reach. Trim the content wrapper's
trailing margin and measure both pending and delivered messages, including the
Tag action, before changing the bubble's shared padding.

When moving a dialog trigger into the desktop title bar, render its dialog outside
that header. The header disables text selection and defines a native drag region;
those semantics must not follow the review content. Check both text selection and
focus restoration, including when the sidebar is hidden.

## Preserve message placement through delivery

The 20 November composer review found that durable outbox entries forced every
pending send into the transcript, even when the confirmed message belonged in
the queue. Persist the chosen placement and test delayed acceptance, reconnect,
and predecessor completion. Keep provider segment order when inserting shell or
delivery entries; turn timestamps cannot order segments around an accepted
instruction. Show local image previews during persistence, but exercise the
reconnect retry path while the save is held to prove nothing dispatches early.
Pre-uploaded image references must retain vision bytes with the accepted turn,
so temporary upload expiry cannot remove history previews or queued drafts.

Test a lost send separately from a lost acknowledgement. A disk-backed outbox
fixture should reopen with the original request ID and text. Repeated failures
need a recovery action beside the saved message and a hint at Send, including
when the queue is collapsed. An accepted receipt must clear the outbox even
while history is loading. Test that removing a failed item unlocks Send with
the next draft still in the composer.

## Give compound fields one input focus frame

The Windows Profile review found overlapping yellow frames: the handle wrapper's
focus treatment and Settings' generic input outline. Scope the input reset to
the compound field while retaining visible keyboard focus on its save button.
An actionable-looking trailing tick should perform the save, with an accessible
name and disabled state, rather than duplicating a separate bottom action.
Exercise this inside Settings as well as onboarding; their focus rules differ.

## Keep Windows caption controls native

When combining application menus with the Windows title row, use Electron's
native controls overlay and reserve its reported area, including at zoomed sizes.
Keep menu triggers outside drag regions and open the existing native submenus.
Restore the editor's focus before invoking Edit actions. Modal Settings needs
its own menu surface because the dialog makes the underlying header inert;
Escape from menu navigation must not also dismiss Settings.


## Show one row per linked computer

The 22 November Windows device-menu screenshot showed Mac mini twice: once as the agent host and once in the access-app roster. The user rejected separate role labels as confusing. Combine the host and its linked desktop apps into one row, including when viewing from another computer. Carry the desktop's local service ID through presence; matching display names alone do not establish identity. This association is display metadata, never authorization. Keep individual access registrations in Devices settings for removal. Check remote and local views, active status, multiple profiles on one host, and hover/focus/offline rename visibility.

## Distinguish unpaired from offline during onboarding

Offer local setup only after authenticated presence confirms no paired
computer. Keep the two square computer options. Name the paired computer on
its card, show whether the agent is connected, and explain unavailable options.
Test an offline paired computer and a local identity arriving after the user
opens the connection step. Show connectivity and build compatibility
separately. Show the compatibility message when a live host requires a
compatible build. Keep exploration available. Wait for the
matching local identity and authenticated ready host before choosing folders.
Describe folder selection as optional and explain that choosing a parent folder
scans for Git repositories in the background. Tell users their configured
repositories are already available.
Show the selected folders as soon as the picker closes. Keep the folder names
visible with the scan result when the user opens the repository picker later.


## Keep settings diagnostics behind a readable overview

The 22 November Notification health review exposed a raw JSON textarea as the
main settings content, with dense explanatory paragraphs and little separation
between actions and status. Lead with session counts, consistent action spacing
and a short privacy note; reveal the technical report on demand. Keep Back at
the main pane's left edge, outside the sidebar and native window controls. Check
expanded diagnostics at narrow widths and app zoom, and retain copy/clear and
computer-switch isolation checks when changing the presentation.

The AI accounts review put the setup choices above the account list and removed
the repeated computer banner. Reuse the onboarding option-card styles. Keep
identity, status, refresh and rename in the list, with secondary actions behind
the row menu. Check labels with one account and with several accounts. When
switching providers, key each row by provider and profile ID. Claude and Codex
both use the ID `current`. The browser fixture checks both existing sign-ins
appear on open, switching providers closes the previous provider’s editing
controls, and an older relay can still serve read-only status.
Show the sign-in cards while the account requests are pending. Keep the
account list independent of computer configuration and verify the layout
with both the connection response and the provider check delayed. Mask
provider email addresses by default and reveal them on hover or keyboard focus.

## Make an empty request inbox explain teamwork

The 28 November desktop review found that a generic empty inbox gave newcomers
little sense of how teammates use requests. Show a clearly labeled example of a
teammate sending a prompt and the recipient choosing a worktree. Pair it with
short copy about approval and a direct action to open Sharing. Keep the example
understandable when still, keep any motion brief, and respect Reduced Motion.
Test that the setup action only navigates, and that unavailable requests get
their recovery message.

## Keep mobile request navigation compact

The 22 November Repository requests screenshot exposed a route-group back label,
excess top space and an oversized body-level create button. Use an icon-only
native back control and the existing header action pattern. Assign top-inset
ownership explicitly: an opaque stack header should not also receive automatic
scroll-content adjustment. Keep tabs evenly sized and empty-state guidance
unboxed. Interaction tests protect navigation and approval guards, but native
rendering must still be checked for spacing, safe areas and large text.

## Keep expanding navigation outside the bar's gesture region

The compact navigation fan is a sibling of the tab pill, not a child of its
pan/long-press detector. The previous panel needed taps to commit on gesture
finalization because the parent could cancel them. Normal Pressables outside
that detector let a scroll cancel a menu selection naturally. Keep hit regions
on the visible labels and icons, leaving blank space available for dismissal.
Check repeated open/close, selection, cancelled drags, rotation, long overflow
lists and large text in the native renderer. Accessibility modal grouping must
include the bar's close control, not isolate only the fan's destinations.

## Show a decision's words whole, and check where a docked card lands

The 8 December phone review of decision cards found four problems that the card
tests, which stub the native views, could not see. Tapping Review looked dead
because the card docks on the composer, which may be scrolled away or covered by
the keyboard. A question was cut off by line limits meant to keep the card small.
Choice labels were cut off because three large glass buttons share one row. A
disabled Undo read as stray grey text. Anything that opens on the composer now
brings it on screen first, text the person has to judge has no line limit,
buttons sharing a row use the regular size and may wrap, and Undo is absent until
it works. Check cards with the longest titles and choice labels an agent can
send, not short sample text.

The tucked-away bar then showed its group name as `Draft pull requ...`, because
the name, Resume, Review and Close shared one row. Words and buttons now take a
row each. Count what shares a row at phone width with the keyboard open.

A fifth round replaced those controls with one flow. Walking the real screens in a
simulator then showed what the stubbed tests and the design study had not: a
checkmark added to the chosen answer took enough width to break "Close task" in
two. Short ticked labels now shrink instead. Render the built component in
`apps/mobile/scripts/decision-preview` before asking the owner to look, including
states the study did not draw.

## Verify native text selection with handles and menu items

When testing direct text selection on iOS 26.5, inspect the edit menu's accessibility
tree and capture the highlight with both handles. UIKit exposes Reply and Copy as
menu items in XCTest. Test moving a handle and assert the selected text passed to
Reply with the surrounding draft intact.

UIKit selection stays within one text view. Test an expanded selection across
two adjacent Markdown paragraphs and check that Reply preserves the paragraph
break. Inspect the message before selecting to catch persistent action buttons
that add space above every reply.

With a writable iPhone Code transcript, scroll until the composer tucks away,
then verify it returns at rest without focusing. Check that selected-text Reply
focuses the existing draft and that tapping an attachment or link leaves keyboard
focus alone. Keep transcript modifier lists stable when opening and closing voice
mode so hosted attachments, artifact cards, and linked replies keep their views.

Start a drag at the latest message with a running turn and a queued draft.
Expo delivers the phase and one geometry sample for that transition. The sample
can still be at the bottom when the drag starts. During the drag and coast, the
composer, queue, floating controls, and tab bar including Stop slide away. In
history, they return together at rest. Verify this using Expo's modifier event
envelope and then repeat it with native touch. A long press
that only enters tracking should leave the controls in place.

In compact iPhone Code, keep the workspace switcher above the session menu with
the composer, queue, and keyboard visible. Reserve the measured height of the
whole control column so the newest message clears both buttons. When a control
is disabled for this layout, omit its view so it takes up no space or hit area.

Measure the ideal width of short selectable user messages independently of the
full-width transcript and message-actions target. Keep UIKit responsible for
wrapping and height. Check short text, long lines, explicit newlines, emoji, and
large text, including selection handles and Reply on the same visible text view.

Keep each bubble's width tied to the displayed font. New selectable Code views
measure their attributed UIKit text, including Dynamic Type and missing-font
fallbacks. The width probe for older builds uses their system body font.

On iPhone, switch away from Code during a reply and return with a draft and
the keyboard open. Repeat after dismissing the keyboard. A hosted row that
reports the full screen width can widen the entire chat by the combined
transcript insets. In the SwiftUI fixture for [#927](https://github.com/opencore-x/lucidity/pull/927),
a 402 pt chat grew to 434 pt. Let the transcript accept the width inside its
padding and align shorter rows to the leading edge. At 320 and 402 pt, check
both sides of the composer, the floating controls and the text gutters.
Repeat in the full app to check native tab transitions and actual row sizes.

## Keep the Code reading position when history grows

The 26 December iPhone Code fixture measured a 1,398-point displacement when
18 older rows were inserted above the reader. The eager SwiftUI stack kept
the same content offset, even with stable row IDs. The lazy stack with stable
scroll targets kept the measured row in place. Measure the same visible row
before and after a delayed page fetch. Exercise latest-message following and a
reconnect while reading up separately. Anchor the start of the viewport so a
reply expanding near its end leaves the reading position alone. Fade newly
loaded rows after their full text has taken its place in the layout. Include a
short chat with a queued draft. Programmatic following briefly reports a gap to
the bottom, so the Code composer should tuck away only during a user gesture.

## Use visible hold feedback as the Send cutoff

Separate tap and hold deadlines left a gap where lifting a finger did nothing.
In Code, use the start of the ring as the cutoff for ordinary Send. Start its
delay when the zero-duration recognizer activates. In the iPhone fixture,
starting from its begin callback let a 500 ms press queue, even though the
timing tests passed. Check a slow release with no turn, a release before the
ring, a release while it fills, and the completed hold with a running turn.
