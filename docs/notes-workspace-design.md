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

- Navigation and the screen header say **Notes**. The browser inherits the app's
  shared large title, which collapses to the center on scroll. The shared avatar
  menu sits at the top right, including its Light Mode / Dark Mode action. The
  document editor keeps a compact header and has the same avatar menu.
  The workspace row shows
  **Lucidity**, its storage location, New note and an overflow menu.
- **Files** is an expandable folder tree, with folders first, file names and
  visible `.md` extensions. Attachments remain alongside notes in their folders.
- **Recent** shows the 50 most recently modified Markdown files with parent
  folder context. Search matches names and paths throughout the vault.
- Expanding a folder selects it as the destination for New note and Import.
  The new-note sheet names that destination. Collapse folders resets it.
- A document shows its folder and actual Markdown filename, then **Read / Edit**.
  Edit exposes plain Markdown in a monospaced editor. The toolbar inserts
  headings, bold text, bullet lists, links and inline code at the selection.
- Read can preview an unsaved draft; switching back to Edit retains the draft.
  Save remains explicit. Existing revision checks, conflict handling and the
  unsaved-navigation guard stay in the production route.
- **Import files** and **Storage & privacy** are secondary overflow actions.
  Existing file export remains available by long press. Normal iCloud syncing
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
| Low | Header consistency | Compact browser title; preview showed a separate appearance button | Shared collapsing large title and real avatar menu in the preview and app | Match navigation and appearance controls elsewhere in Lucidity |

Existing DM Sans fonts and Lucide icons are retained. Regular icons use 1.5-point
strokes; selected/semibold controls use 2 where appropriate. The Read/Edit control
uses concentric radii (8 inner + 3 padding = 11 outer). Common actions respond
immediately with background/opacity feedback; there is no decorative entrance,
tree, tab or typing animation. Native sheets honor reduced-motion settings.
Icon controls have accessibility labels and 44-point targets; editor tabs add
vertical hit slop to their 38-point visible surfaces.

## Verification and evidence

The isolated fixture uses the **same VaultBrowser and NoteDocument components**
as production, with synthetic in-memory notes. The preview now uses the real
native stack, shared header settings and **UserMenu**, replacing its earlier
custom header/theme button. Only UserMenu's account/query/router hooks are
substituted by the isolated Metro config; account actions are inert and its
appearance action remains real. It does not access an account or Ankit's vault.

- Mobile TypeScript and formatting checks passed.
- 16 focused TypeScript/plugin tests passed, covering the file tree, Markdown
  insertion, link handling, path safety, revision preservation and configuration.
- Simulator XCTest passed folder expansion, opening a note, source editing,
  formatting, unsaved Read/Edit round-trip, Save, privacy, search, create and
  Recent. It also checks keyboard visibility and toolbar placement.
- Header follow-up: both simulator workflows pass with native navigation
  (2 tests, 0 failures). Verified large-title collapse/centering and selecting
  Light Mode from the shared avatar menu; refreshed the screenshots below.
- Reviewed dark/light browsing and reading, source editing with and without the
  software keyboard, search, Recent and Storage & privacy screenshots.
- Production iOS Metro export passed. No new native module or dependency was
  introduced by this redesign.

Saved synthetic previews:

- [Large Notes header](assets/notes-workspace-2026-09-18/header-expanded.png)
- [Expanded file tree](assets/notes-workspace-2026-09-18/files-dark.png)
- [Markdown source and keyboard](assets/notes-workspace-2026-09-18/editor-keyboard.png)
- [Reading view](assets/notes-workspace-2026-09-18/reading-dark.png)
- [Light appearance](assets/notes-workspace-2026-09-18/files-light.png)
- [Collapsed header](assets/notes-workspace-2026-09-18/header-collapsed.png)
- [Shared avatar menu](assets/notes-workspace-2026-09-18/account-menu.png)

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

Review outcome for the implemented and inspected Notes design: **Approve**.
