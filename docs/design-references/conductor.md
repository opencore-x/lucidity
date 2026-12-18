# Conductor desktop reference

The owner explicitly chose Conductor's minimal UI as the reference for simplifying Lucidity Code on 8 November 2026. Start with these real app screens before changing the desktop layout. Keep Lucidity's head mark, mandatory sign-in and mobile wording including Repositories, Main, Worktrees and New worktree. Follow the [18 December desktop accent update](../taste.md#desktop-branding-8-november-2026) for color. The reference does not approve every Conductor interaction or turn its terminology into Lucidity terminology.

The captures show Conductor 0.93.0 (build 0.93.0) on macOS 26.5.2 (25F84), in a 1871 × 1050 window, dark theme, 130% app zoom, low-contrast mode off and Dracula code theme. These are the existing user's settings, not product defaults. Compare information hierarchy and relationships before comparing pixel sizes with Lucidity. The images are original window captures from the running app, not mockups or reconstructed screens.

## What to study

- **One place for each kind of context.** Repository/worktree navigation stays left, the conversation or file occupies the center, and file/review tools stay right. Secondary actions are attached to the item they affect.
- **Compact persistent chrome.** The breadcrumb and tab row identify the work without several full-width title and status rows. Stable account/computer information fits in the sidebar header.
- **Controls appear where they are useful.** Display filters, workspace actions, model selection and branch choices expand from small triggers. Important choices remain discoverable through labels, shortcuts and menus.
- **A composer with a clear primary action.** The creation form starts with a prompt, repository and model. Extra configuration opens on demand. File previews retain a compact composer below the document.
- **Consistent secondary surfaces.** Settings use a category sidebar, simple section titles, separators and aligned controls. The search/action palette uses one field and short grouped result rows.
- **Restrained surfaces.** Few nested cards, quiet borders and small status accents leave more attention for content. Preserve meaningful connection, approval, loading and failure states when simplifying Lucidity.

These are observations from the captured build. The owner approved minimal UI and the right-side file tree, then approved repository accordions, short labels, two header rows, charcoal surface hierarchy, a simpler transcript, a stronger composer and an optional frosted left sidebar. Keeping a composer beside files and moving its terminal remain proposals to evaluate.

## Screens and capture coverage

[Browse the visual gallery](conductor-gallery.html), or open individual screenshots below. Start with the conversation, focused conversation, file preview and model menu to see the hierarchy across states. The [manifest](../assets/conductor/2026-11-08/manifest.json) records capture times, original PNG checksums and limitations for all 25 images.

| Screen | What to inspect |
| --- | --- |
| [Conversation, Changes and terminal](../assets/conductor/2026-11-08/01-workspace-conversation.png) | Repository groups stay left, conversation stays central, and changes plus terminal share the right column. |
| [Home with an existing filter](../assets/conductor/2026-11-08/02-home.png) | Search and filters share one toolbar; the empty result has one recovery action. The existing repository filter was preserved. |
| [Home display menu](../assets/conductor/2026-11-08/03-home-display-menu.png) | Optional row details live in a small checkbox menu rather than another permanent toolbar. |
| [Create workspace form](../assets/conductor/2026-11-08/04-create-workspace.png) | A focused prompt-first modal exposes repository and model beside the prompt; no long setup wizard. Opened and cancelled without submission. |
| [Create branch options](../assets/conductor/2026-11-08/05-create-options.png) | Target branch is disclosed on demand in a compact popover. No branch choice was changed. |
| [Global search palette](../assets/conductor/2026-11-08/06-global-search.png) | One palette covers workspaces, projects, actions and settings, with recent items before typing. |
| [Command palette actions](../assets/conductor/2026-11-08/07-command-actions.png) | Action names and keyboard shortcuts share a row, avoiding a permanent button for each command. |
| [General settings](../assets/conductor/2026-11-08/08-settings-general.png) | Settings use a categorized sidebar and simple label/description/control rows with separators. |
| [Appearance settings](../assets/conductor/2026-11-08/09-settings-appearance.png) | App zoom is 130%, dark theme is selected, low-contrast mode is off, and code theme is Dracula. Those values were left unchanged. |
| [Keyboard shortcuts](../assets/conductor/2026-11-08/10-keyboard-shortcuts.png) | A searchable list makes shortcuts discoverable with aligned shortcut badges and edit affordances. |
| [Default models](../assets/conductor/2026-11-08/11-settings-models.png) | A small chosen-model loadout sits above the provider catalog. This configuration surface is separate from daily chat. |
| [Repository context menu](../assets/conductor/2026-11-08/12-repository-menu.png) | Creation, configuration and repository maintenance stay in a contextual menu. |
| [Repository configuration](../assets/conductor/2026-11-08/13-repository-configuration.png) | Repository settings reuse the settings layout and reveal repository-specific subnavigation. Local filesystem paths are visible. |
| [Worktree context menu](../assets/conductor/2026-11-08/14-workspace-menu.png) | Unread, pin, status, section, rename and archive actions are hidden until needed; archive is visually separated. |
| [Composer model menu](../assets/conductor/2026-11-08/15-composer-model-menu.png) | The composer shows one short model label; a popover contains the selected loadout and secondary controls. |
| [Composer effort submenu](../assets/conductor/2026-11-08/16-composer-effort-menu.png) | Effort options are a nested submenu, keeping the composer quiet. The checked value remained Extra high. |
| [Composer actions menu](../assets/conductor/2026-11-08/17-composer-attachments.png) | Issue/worktree links, plan mode and attachment access share one small contextual menu. No action was selected. |
| [Expanded file tree, terminal collapsed](../assets/conductor/2026-11-08/18-file-tree.png) | Folders and type icons communicate hierarchy; a collapsed terminal leaves only its tab strip below the tree. |
| [Markdown preview with chat composer](../assets/conductor/2026-11-08/19-markdown-preview.png) | A readable document preview replaces the center content while a compact composer remains available at the bottom. |
| [Markdown source with chat composer](../assets/conductor/2026-11-08/20-markdown-source.png) | Source view, line numbers and a small file toolbar occupy the same central surface; the composer remains visible. |
| [File context menu](../assets/conductor/2026-11-08/21-file-context-menu.png) | View, Attach in chat, Open in and path-copy actions appear only on demand. |
| [Changes with terminal collapsed](../assets/conductor/2026-11-08/22-changes-list.png) | A count and compact per-file additions/deletions summarize the work. The collapsed terminal keeps attention on the files. |
| [Diff viewer with chat composer](../assets/conductor/2026-11-08/23-diff-viewer.png) | The central diff combines a short path toolbar, mode controls and Viewed checkbox, with the compact composer retained. |
| [Changes file filter](../assets/conductor/2026-11-08/24-file-search.png) | The file filter appears inline only when invoked. This is filename filtering, not a demonstrated full-text search. |
| [Conversation with both sidebars hidden](../assets/conductor/2026-11-08/25-focused-conversation.png) | Sidebars can disappear independently while the conversation and composer retain a readable centered width. Both were restored. |

The gallery covers the main work surfaces and selected menus/settings, not every Conductor page. Home retained an existing repository filter and shows no results. Only dark appearance at the existing zoom and window size was captured. Account/billing/environment panes, cloud/mobile/team flows, onboarding and error states are outside this set. The filename-filter field was opened without entering a query; full-text search behavior was not tested. Creation forms, model menus and file previews were opened and dismissed without submitting, editing, running commands or changing preferences.

These live captures contain account display names, repository/worktree labels and some local paths. Keep them as internal references in this private repository, not public marketing assets. No credentials, email/account page or secret-file content was observed. Originals remain under `.context/conductor-reference/raw/` in the capture workspace; the committed copies are byte-identical. The source is the installed [Conductor Mac app](https://www.conductor.build/). Both sidebars, the original conversation, Changes and the terminal were restored after capture.

## Applying this to Lucidity Code

The live comparison found Lucidity stacking branding, computer/account status, worktree details, tabs and an Agent row above the conversation. Its flat list combined Main entries from many repositories with isolated worktrees. Start a simplification pass with those repeated layers and navigation relationships, then verify the same states with a realistic number of repositories and long conversations.

Keep availability explicit. In the live Lucidity check at source `808dbc16`, the paired computer did not advertise `workspace-io`: Files was blank and Changes incorrectly said the working tree was clean, while Terminal correctly explained that the computer needed an update. A clean design must still distinguish unavailable data from an empty or clean result. This is a recorded defect, not a fix delivered by this reference library. The paired-computer release and native Windows acceptance remain separate work in [the desktop handoff](../lucidity-code-handoff.md).

The subsequent implementation fixes that unavailable-host display and applies the approved hierarchy. [Lucidity Code at 130% zoom](../assets/lucidity-code/2026-11-08/minimal-ui.png) is an original macOS window capture of the real Electron renderer with isolated sample conversations, not a production conversation or a mockup. Its native sidebar material comes from [Electron vibrancy](https://www.electronjs.org/docs/latest/api/browser-window#winsetvibrancytype-options-macos); Reduce Transparency/high contrast and other platforms use solid charcoal. The capture includes a local unsaved file draft to verify that simplifying navigation retained editing state. The source and validation context are in the desktop handoff.

Read [taste](../taste.md#desktop-layout-8-november-2026), inspect the relevant full-size captures, then inspect the running Lucidity screen before editing. After implementation, exercise file opening, menu dismissal, draft retention, keyboard navigation, resizing and unavailable-host states. Do not call screenshot similarity functional acceptance.
