# Native UI review lessons

I caught these mistakes while reviewing the recovery and saved-workflow screens in [PR #444](https://github.com/opencore-x/lucidity/pull/444) on 6 October 2026. The first implementation worked, but it needed a separate native design pass. Keep improving this guide when a review exposes another repeatable mistake. These are implementation lessons; confirmed aesthetic preferences stay in [taste.md](taste.md), and dated screenshots stay in [the native UI reference](design-references/lucidity-ui.md).

## Make the next decision easy to find

I initially put the original prompt, response, tool evidence and workspace details ahead of the instruction field. A long interrupted run pushed the useful action far down the screen. The corrected review opens with what happened and what needs checking, groups supporting evidence into expandable rows, then offers one new instruction. Keep blocking errors and the reason an action needs care visible outside collapsed details. Put a failed save beside the field or action that failed; leave connection and loading errors with the screen's availability state.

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

Use the production component and normal navigation in a dedicated native fixture. Put theme and connection switches on a separate preview menu so they do not change the screen's composition. The [recovery preview](../apps/mobile/scripts/recovery-preview/README.md) is a working example; it records which parts are real and which services are synthetic.

For the affected flow, check both platform implementations in light and dark, then increase system text size with realistic long content. Open disclosures, scroll to the primary action, type with the native keyboard, submit, leave and reopen. Exercise the relevant loading, empty, disconnected, saving, error and accepted states. Verify the saved value and resulting action count as well as the visible text. For recovery, a rapid double tap must create one continuation and retain held follow-ups. If a platform or state was not exercised, record that limit instead of calling the whole flow verified.

The preview itself can mislead a review. Android initially showed a blank fixture because font asset loading failed; the recovery fixture now exposes loading failures and serves its fonts through a local route. Changing Android font scale recreated the activity and returned to the preview menu, so a screenshot taken immediately afterward showed the wrong screen. Fast automated iOS typing also dropped characters during this session. Check the visible field and persisted value, and retry with deliberate native input before diagnosing a product bug. Keep fixture setup fixes in the fixture; the README holds the device-specific setup details.

## Keep evidence that the next review can trust

I accidentally named light captures “dark” and dark captures “light” while switching themes. Open every retained image before naming or indexing it. Wait for navigation, appearance changes and keyboard dismissal to settle, then confirm the actual screen, theme and state. A filename or successful screenshot command is not evidence of what was rendered.

Save originals under `.context/`. Copy only the useful inspected captures into the dated asset directory and index them using the [capture convention](design-references/lucidity-ui.md). Record the source revision, native client, device/OS, text size, state, fixture substitutions and remaining validation limits. A synthetic continuation or disabled automation action needs that context. Native fixture acceptance does not prove live provider access, external delivery or owner approval.

When adding a lesson, describe the observed symptom, the mistaken assumption, the correction and a source or capture that demonstrates it. Update an existing entry when new evidence changes it; mark outdated examples as superseded. Keep setup commands in the relevant fixture README and aesthetic decisions in `taste.md` so this guide stays useful without becoming another conflicting design system.

The 13 October report for #504 had 121,776 transcript-subtree profiler callbacks but only 2,032 chat-surface renders. A parent render counter misses animation work in its children: `ThinkingOrb` was publishing a new picture through React state every frame. Its regression test reproduces 600 additional React commits over 600 frames in the original implementation, and zero with the picture passed through a Skia-observed shared value. Measure the painter separately (`orb.record.ms`), since removing React commits does not remove its JS drawing cost. These checks establish unnecessary rendering work, not the cause of phone heating or a measured improvement in long-chat scrolling; those still need a phone comparison.

## Check who supplies list-row spacing on Android

The 23 October Android project screenshot showed task titles against the screen edge, separate touching row backgrounds and no separators. The iOS screen relied on an implicit SwiftUI list section, while Android's compatibility layer only supplies the grouped surface and row insets through an explicit `Section`. Wrapping the project header and task rows in one section restores that layout on Android and preserves iOS. Avoid automatically wrapping every list child: components such as `ListBottomInset` also occupy that position and must not become padded cards. Honor the header's hidden-separator modifier when drawing section dividers, and give the Android row and filter text the shared font explicitly. Verify both the active `List.ForEach` and completed fragment branches, view-only rows, themes and larger text. The [23 October captures](design-references/lucidity-ui.md) use synthetic tasks; they also confirm that zero-subtask counts are hidden while `0/1` stays visible.


The same day's signed-in Android review confirmed that the populated project and Today rows have the corrected grouping, but Search's no-results message and the missing-profile message still touch the left edge. Both bypass `Section` and supply only vertical padding. Inspect empty and error branches independently of populated rows; a section somewhere in a screen does not cover every branch. Search also showed dark text on its dark native search header and a clipped create-task icon, which are separate from the missing section. These remain findings, not fixed behavior. The Today empty/error branches were inspected in source only because the live account had overdue tasks.

Use realistic list sizes alongside small visual fixtures. In this review, a project with 220 active tasks rendered, then Android's low-memory killer terminated the process (about 1.2 GB resident memory reported). The shared List is a ScrollView and mounts the active rows together. This warrants profiling and bounded or virtualized rendering; the kill alone does not isolate which component allocated the memory. Increasing emulator RAM allowed the remaining review, but is not a product fix. This was a development bundle at `78924432` on the existing Android 0.2.6 (1338) client, API 36.1, normal text size, dark appearance. The older client also lacked ParakeetSttAndroid; its error overlay was dismissed. Do not generalize these runtime findings to the current release binary without retesting it. Account-data captures remain in the workspace's `.context/android-real-data/`, not the public screenshot archive.
