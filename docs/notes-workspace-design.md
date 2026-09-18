# Notes workspace design

18 September 2026 · Lucidity #448 · implemented in the working tree.

## Direction

Ankit asked for **Notes** in navigation and an Obsidian-like Markdown workspace.
The vault feeling comes from the user's folders, portable files and familiar
editor. Broader vault features and vault marketing are deferred to a later pass.
This supersedes the earlier prominent “Your personal vault” screen treatment.

Applied the requested [better-ui skill by Jakub Krehel](https://raw.githubusercontent.com/jakubkrehel/skills/main/skills/better-ui/SKILL.md)
and [emil-design-eng skill by Emil Kowalski](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/emil-design-eng/SKILL.md),
alongside the repository's native UI conventions. The remote skill sources were
read directly; this did not install or update dependencies.

## Experience

- Navigation and the browser header say **Notes**. The browser inherits the app's
  shared large title, which collapses to the center on scroll. The top-right
  sidebar icon opens a file drawer from the right on both Notes screens. The
  compact Markdown header shows the note name, truncated when needed. The
  sun/moon button lives inside the drawer and uses the app's shared theme.
  The workspace row shows
  **Lucidity**, its storage location, New note and an overflow menu.
- The drawer searches names and paths, expands nested folders, highlights the
  current file and opens its parent folders. It closes before opening a selected
  file or attachment. Switching Markdown documents replaces the current editor;
  unsaved changes retain the same Keep editing / Discard guard as back navigation.
  Close, backdrop and Android back dismiss it; reduced motion skips the slide.
- **Files** is an expandable folder tree, with folders first, file names and
  visible `.md` extensions. Attachments remain alongside notes in their folders.
- **Recent** shows the 50 most recently modified Markdown files with parent
  folder context. Search matches names and paths throughout the vault.
- Expanding a folder selects it as the destination for New note and Import.
  The new-note sheet names that destination. Collapse folders resets it.
- The existing **Read / Edit** control floats at the bottom right, 12 points above
  the footer; Save sits beside it while editing. There is no top control row.
  With the keyboard open, the controls float above the formatting toolbar.
  Its full Markdown filename,
  note icon and folder subtitle sit lower in a translucent, softly blurred footer.
  Footer text is another 8 points lower. Content scrolls beneath the controls
  and footer; measured padding lets the last lines scroll clear of both.
  Long filenames wrap in the footer; edge and home-indicator clearance is retained.
  Edit exposes plain Markdown in a monospaced editor. The toolbar inserts
  headings, bold text, bullet lists, links and inline code at the selection.
- Read can preview an unsaved draft; switching back to Edit retains the draft.
  Save remains explicit. Existing revision checks, conflict handling and the
  unsaved-navigation guard stay in the production route.
- **Import files** and **Storage & privacy** are secondary overflow actions.
  File export remains available by long press in the browser. Notes also expose
  **Delete** in the browser and drawer, followed by a confirmation naming the
  file and the iCloud/device scope. Deletion uses the confirmed revision, preserves
  folders and attachments, and refreshes the list after success. An open dirty
  note must be saved or discarded before deletion. Normal iCloud syncing
  stays quiet; actionable opening, upload and save failures still surface.

The editor is a Markdown source editor with a reading preview. Syntax coloring,
Obsidian plugin parity, backlinks and a graph are outside this design pass.

## Design review

Severity describes the issue in the preceding design; the After column records
the implemented correction.

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| Medium | Main screen | Large vault introduction and document-category controls dominated the page | Compact workspace row, Files/Recent and an expandable tree | Make browsing and writing the primary purpose |
| Medium | File navigation | Opening a folder replaced the current list | Inline expansion preserves sibling folders and nested context | Make the vault's structure familiar and easy to scan |
| Medium | Editor | Generic preview and source input with a header action | Filename, Read/Edit control and working Markdown toolbar | Make editing Markdown explicit and accessible |
| Medium | Draft preview | No dedicated way to preview unsaved source | Read previews the draft without saving or discarding it | Let users inspect formatting while retaining control of their changes |
| Low | Visual hierarchy | Multiple prominent filled surfaces and trust messages | Neutral surfaces, structural dividers, quiet accent and secondary privacy details | Reserve visual emphasis for the active folder and content |
| Low | Editing layout | Save changed the filename row's height; keyboard review found a toolbar gap | Stable row height, navigation-derived keyboard offset and safe-area padding | Keep content stable and tools reachable while typing |
| Low | Text details | Generic file rows and weak Markdown styling | Monospaced extensions/source, stronger reading hierarchy and visible links | Reinforce the portable-file/editor model |
| Low | Header consistency | Compact browser title and profile menu | Shared collapsing browser title; file drawer on the right; appearance inside drawer | Keep file navigation accessible and reduce document chrome |
| Medium | Switching files | Return to the main browser to find another note | Searchable drawer with current-file highlight and guarded editor replacement | Browse the vault without losing drafts or adding a long back stack |
| Medium | Document space | Separate filename/folder and Read/Edit rows; solid footer | Truncated navigation title, floating controls above the lower blurred file footer | Give the Markdown more room and let content flow beneath the controls |

Existing DM Sans fonts and Lucide icons are retained. Regular icons use 1.5-point
strokes; selected/semibold controls use 2 where appropriate. The Read/Edit control
uses concentric radii (8 inner + 3 padding = 11 outer). Common actions respond
immediately with background/opacity feedback; there is no decorative entrance,
tree, tab or typing animation. Native sheets honor reduced-motion settings.
Icon controls have accessibility labels and 44-point targets; editor tabs add
vertical hit slop to their 38-point visible surfaces.

## Verification and evidence

The isolated fixture uses the **same browser, editor, drawer, file rows, header
actions and unsaved-navigation guard** as production, with synthetic in-memory
notes and a real native stack. Appearance changes use the real theme hook. The
previous avatar fixture is removed. It does not access an account or Ankit's vault.

- Mobile TypeScript and formatting checks passed.
- 16 focused TypeScript/plugin tests passed, covering the file tree, Markdown
  insertion, link handling, path safety, revision preservation and configuration.
- Simulator XCTest passed folder expansion, opening a note, source editing,
  formatting, unsaved Read/Edit round-trip, Save, privacy, search, create and
  Recent. It also checks keyboard visibility and toolbar placement.
- Drawer follow-up: mobile TypeScript and 8 relevant tree/Markdown tests pass.
  Browser/editor/theme and header-collapse simulator scenarios pass. The new
  drawer scenario also passes: right-edge placement, nested expansion, search,
  selection highlight, light mode, backdrop dismissal, Keep editing preserving
  the draft, Discard opening the next file, and Back returning to the browser.
  The first drawer run had an ambiguous test selector matching the obscured page;
  scoped it to the drawer and reran successfully (35.262 seconds, 0 failures).
  Artifacts: `/private/tmp/lucidity-notes-drawer-ui.xcresult` and
  `/private/tmp/lucidity-notes-drawer-focused.xcresult`.
- Reviewed dark/light browsing and reading, source editing with and without the
  software keyboard, search, Recent and Storage & privacy screenshots.
- Production iOS Metro export passed. No new native module or dependency was
  introduced by this redesign.
- Compact document follow-up: mobile types/formatting pass. Browser/editor and
  drawer/unsaved-guard scenarios pass (2 tests, 77.776s); compact geometry,
  dark/light, long filename wrapping and final-line clearance pass (14.744s).
  The scrollable fixture shows content underneath the blur and verifies the
  final paragraph can scroll clear. Remounting the native blur on appearance
  changes resolves its active intensity animator during theme switching.
  Artifacts: `/private/tmp/lucidity-compact-notes-workflows.xcresult` and
  `/private/tmp/lucidity-compact-notes-scroll-final.xcresult`.

Saved synthetic previews:

Latest floating-controls/delete follow-up: 4 simulator scenarios pass (120.097s),
covering browser/editor, floating position, footer clearance and long names,
confirmed/cancelled deletion from browser and drawer, and unsaved navigation.
Mobile types and 16 focused TS checks pass; 31 native file safety checks pass.
The new deletion bridge also passes a signed iPhone build. UI fixture data and
native test files are disposable; no real vault files were deleted.
Artifact: `/private/tmp/lucidity-notes-floating-ui.xcresult`.

- [Large Notes header](assets/notes-workspace-2026-09-18/header-expanded.png)
- [Expanded file tree](assets/notes-workspace-2026-09-18/files-dark.png)
- [Markdown source and keyboard](assets/notes-workspace-2026-09-18/editor-keyboard.png)
- [Reading view](assets/notes-workspace-2026-09-18/reading-dark.png)
- [Light appearance](assets/notes-workspace-2026-09-18/files-light.png)
- [Collapsed header](assets/notes-workspace-2026-09-18/header-collapsed.png)
- [Right-side drawer](assets/notes-workspace-2026-09-18/drawer-dark.png)
- [Current file in its folder](assets/notes-workspace-2026-09-18/drawer-current-file.png)
- [Light drawer](assets/notes-workspace-2026-09-18/drawer-light.png)
- [Compact document, dark](assets/notes-workspace-2026-09-18/compact-reading-dark.png)
- [Compact document, light](assets/notes-workspace-2026-09-18/compact-reading-light.png)
- [Long title and full filename](assets/notes-workspace-2026-09-18/long-title-light.png)
- [Final lines clear the footer](assets/notes-workspace-2026-09-18/footer-end-clearance-dark.png)
- [Note long-press actions](assets/notes-workspace-2026-09-18/file-actions.png)
- [Deletion confirmation](assets/notes-workspace-2026-09-18/delete-confirmation.png)

The fixture's import/export/attachment callbacks are placeholders. These UI tests
do not prove native document operations, real iCloud sync, the authenticated
production route tree or uninstall survival. Physical-device/Android, compact-width, largest text sizes,
VoiceOver and reduced-motion setting verification remain outside this visual
pass. Loading/error/empty states are retained in code but were not separately
captured in this pass.

**Not shipped.** #448 remains in progress with its existing storage/device release
checks. The validation flag remains in place. See
[the implementation checkpoint](personal-vault-implementation.md) for those gates
and [the separate Journal audit](journal-personal-vault.md).

The requested AI composer is captured separately in [#451's plan](notes-ai-editor.md).
Ankit approved the inline interaction for later implementation. Edits update the
draft with Undo, and the existing Save action persists them. Questions only answer. No AI implementation
is included in this UI pass.

Review outcome for the implemented and inspected Notes design: **Approve**.
