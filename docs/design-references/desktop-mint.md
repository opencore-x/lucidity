# Desktop accent review, 18 December 2026

The [desktop brief](../taste.md#desktop-branding-8-november-2026) calls for the green direction of lucidity.build while preserving Lucidity's charcoal hierarchy. Owner review of the result is pending.

## What changed

The [website palette](../../apps/api/assets/website/styles.css) supplies the mint value. The [desktop styles](../../apps/desktop/renderer/styles.css) pair it with dark ink for primary actions. The sign-in button's calculated text contrast is 11.2:1 at rest, 12.9:1 on hover and 8.6:1 while pressed. These ratios apply to that opaque pair only. Gradients mark selected rows, the composer and the entry surfaces. The main reading canvas stays neutral.

The initial review found violet on Send, navigation, profile initials, model slots, task selection, project defaults, Chat controls, setup cards and editor selections. Plan links and several helper labels were blue. Tabbing to the narrow Settings navigation and opening the MCP panel also revealed browser-generated blue outlines. Both now use explicit mint focus indicators. The handle chooser had a separate gold action and focus treatment.

Preserved the Codex marker and provider effort scales, Lucidity's mark, syntax highlighting, alternate editor themes, operation auroras, additions and deletions, warning and handoff colors, Chat unread badges and explicit project colors. The purple Studio dot in the comparison belongs to the fixture project.

## Matched captures

macOS 26.5.2, dark desktop, default text settings and synthetic data. For the first three sheets, left is `3695a602`, right shows the shared theme from `85e76860` for Code and sign-in, plus the Tasks and Chat changes through `f8c324c6` and neutral label changes from `7ad3c682` for the other captures. The later MCP outline and handle changes are outside those views. The comparison sheets show unscaled captures from the production renderer. Chrome uses a local bridge. Electron uses temporary profiles and synthetic services.

| Comparison | Surface and viewport | Capture method |
| --- | --- | --- |
| [Workspace](../assets/ui/2026-12-18/desktop-workspace.png) | Code worktree menu and draft at 1280 × 800, Tasks project detail at 1480 × 960, direct Chat at 1440 × 960 | 100%. Chrome for Code and Chat, Electron for Tasks |
| [Setup](../assets/ui/2026-12-18/desktop-setup.png) | Signed out at 1280 × 800, computer chooser and model settings at 1480 × 960 | Chrome at 100% |
| [Compact](../assets/ui/2026-12-18/desktop-zoom.png) | Appearance focus, compact task detail and restored Chat draft at 1000 × 650 | 130%. Chrome CSS zoom for Appearance, Electron native zoom for Tasks, Chrome viewport and scale emulation for Chat |
| [Handle setup](../assets/ui/2026-12-18/desktop-handles.png) | Offer at 1440 × 960 and Chat setup at 1000 × 650 | Electron at 100% and 130%. Left is `7ad3c682`, right is `d7258b86` |

## Coverage

Run the [desktop scripts](../../apps/desktop/scripts) after building the renderer. All checks below use synthetic accounts and repositories. They exercise individual flows, with no live provider requests.

| Surface | Reviewed states and findings |
| --- | --- |
| Code | Sidebar hover, selected modes, worktree menu, agent reply, draft, queue pause and recovery, attachment previews, Activity, Plan and decisions. Checked loading, disconnected and retry states, keyboard disclosure and reduced motion. |
| Editor and overlays | A local extension of the composer fixture at 1440 × 930 exercised the file filter, open TypeScript file, terminal with mock output, search results, clean Changes and Quick Open. Also inspected MCP, team requests, approval and announcement dialogs. No live shell was used. |
| Tasks | Native project, selection, quick add, detail, resize, focus, Activity, comments, retries and linked Chat detail. Checked 1480 × 960, 1000 × 650 and 1280 × 560 at 100% and 130%, plus 760 × 620 at 130%. A separate comparison of the seven sidebar snapshots matched markup, geometry and non-color styles. The harness's full style equality comparison was inapplicable because selection colors changed. |
| Chat | Direct and group conversations, unread markers, private follow-ups, receipts, restored draft, profile and project, group selection, empty, error and retry. Checked 1440 × 960, 520 × 820, the compact comparison and group picker at 380 × 420 CSS pixels with 1.3 scale. |
| Settings and account | Appearance, Profile, Devices, provider accounts, defaults, Voice, Schedule, Computer, notifications and update states. Checked keyboard navigation, stale responses, disconnected states, permission changes, sign-out and recovery. |
| Entry | Local signed-out renderer with focus, hover, press and pending states. Computer choice, offline, switch confirmation and restore retry in the personal fixture. |
| Accessibility | Emulated increased contrast and reduced transparency in Chrome. The personal fixture asserts a solid composer without backdrop blur or a gradient. Checked the sign-in background under both preferences. |

## Limits

Windows, installed-app vibrancy, platform-wide accessibility settings, live sign-in, real pairing, provider authorization, actual updates and production data were outside these checks. Notes remains hidden. Mobile and the website are unchanged.
