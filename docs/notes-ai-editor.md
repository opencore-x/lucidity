# Notes AI editor plan

18 September 2026 · Lucidity **#451**
(`01a0b38a-94a2-7fae-af6f-2ff63b6c00b3`), child of #448.
Ankit approved this interaction and asked to implement it later. The task remains
pending; the Notes UI does not implement this feature yet.

## Agreed interaction

Ankit clarified that AI should work **inline in the document**, including
paragraph replacements and whole-note changes. This replaces the earlier chat
sheet proposal. The document remains the working surface; reuse suitable input
and transport pieces from chat without bringing its transcript layout into Notes.

Phone layout: a small **Ask Lucid** control in the existing bottom
area/formatting toolbar. Selecting text exposes an Ask Lucid action; a paragraph
action targets its whole paragraph. A compact prompt bar sits just above the
keyboard, with the affected text kept visible. Show a quiet scope label such as
**Selected text**, **This paragraph**, **Insert here** or **This note**. Optional
Shorten / Fix grammar / Turn into bullets shortcuts sit beside the custom prompt.
This interaction is approved for later implementation; visual details can be
refined in the editor prototype.

An editing request shows progress at its target while retaining the original
text. Once complete and validated, it updates that region in place as one undoable
operation, briefly highlights the change, and offers Undo and a follow-up prompt.
“Shorter” or “Keep the dates” refines that same edit. Multiple regions in a
whole-note edit share an undo group; avoid constantly moving the user's viewport.

Selection targets the selected text; a paragraph action targets that paragraph;
an insertion action uses the cursor. With no selection, the note supplies context
and the instruction determines affected regions. No selection is not permission
to rewrite everything. Clarify only genuinely ambiguous intent/targets and keep
scope changes visible. No separate Ask/Edit modes or repeated permission dialogs.

Questions produce a dismissible contextual answer near the relevant paragraph,
or a compact answer panel for the note. Answers and AI controls are not Markdown
content. **Insert below / Add to note** makes an answer part of the document only
when requested.

Ankit asked Codex to choose and explain the saving behavior. The chosen default
is **apply to the draft, offer Undo, use the existing Save action**. For example,
“Turn this into a checklist” updates the visible text; the user can continue
editing, undo the change, or save it. “What is missing from this plan?” only
answers. AI replies do not automatically write the iCloud file.

This retains one familiar Save action without adding an approval dialog. It also
keeps an unwanted rewrite out of the durable file while the user considers it.
Save continues to use the existing revision checks and coordinated file write.

Use the active draft, including unsaved typing, as default context. Include
selected text when relevant. Broader vault searches follow the user's request;
do not silently attach the whole vault. Preserve plain Markdown, frontmatter,
links and attachments.

## Implementation boundaries

- First prototype selection/paragraph targeting, prompt placement, keyboard/focus,
  replacements, highlights and Undo with synthetic local edits. Source mode has
  native TextInput selection offsets; the reading renderer still needs a reliable
  mapping from each visible paragraph to the original Markdown. Verify the smallest
  adequate extension before selecting a new editor dependency. Preserve source
  bytes outside edited ranges, including Obsidian markup and frontmatter.
- Reuse suitable composer input/voice/model primitives and existing transport,
  with document-scoped sessions. Do not embed the full chat layout or general Ask
  and Code conversation state.
- Bind replies to account/vault, note path, request ID and draft revision. A
  delayed reply must not overwrite later typing or another note/account.
- Return structured edits for the phone to apply to the current draft. Existing
  MCP `write_note` / `edit_note` mutate files directly and have no editor Undo or
  expected-revision parameter; do not use them behind an open unsaved draft.
- Undo must preserve subsequent manual edits. A blind full-document rollback is
  insufficient. Apply retries idempotently; preserve failed/conflicting proposals
  without forcing the user to lose their work.
- Preserve original text until an edit completes. Any partial streaming preview
  is transient UI, with cancellation restoring the original region. It must not
  leave a partial edit or AI metadata in the file.
- Keep operation/follow-up context when dismissing/reopening the prompt. Durable
  AI history is outside v1: current `lucid-sessions.json` lives in the app sandbox
  and is lost on uninstall. Do not imply cross-device or uninstall-safe history.
- Treat note content as data, not tool authority. Limit mutation scope, bound
  context size, and keep note content out of diagnostics/analytics.

The current composer/daemon requires the connected computer. Explain unavailable
state while keeping manual editing usable. Mobile-direct/cloud-only inference is
a separate architecture decision.

## Privacy wording

The vault remains user-owned storage, with no Lucidity-hosted vault copy. AI
processing uses the configured provider, and the current relay carries request
and reply data through Lucidity infrastructure. Do not claim that all AI content
stays on-device or that Lucidity never sees it. Use the remembered connection-level
disclosure from #448 and verify transport/provider retention before final copy.

## Acceptance and starting points

Exercise inline partial-text/paragraph replacement, insertion at the cursor,
whole-note changes, questions without mutation and follow-up edits. Check source
range mapping with duplicate paragraphs, emoji, lists, code and frontmatter.
Exercise unsaved context, Undo after further typing,
duplicate replies, cancellation, interrupted streams, offline computer, note and
account switches, large files, external changes, save conflicts and Markdown
preservation. Check keyboard, accessibility, dark/light and compact layouts.

Relevant code: `components/native/LucidComposer.tsx` and its Android twin,
`hooks/useLucidAsk.tsx`, `lib/sessionStore.ts`, `app/note/[id].tsx` in mobile;
`apps/daemon/src/room/context.ts`; `packages/mcp-server/src/tools/notes.ts`.
The live task contains the full implementation scope. No Journal migration is
included; that remains #450.

Interaction reference: [Notion AI inline](https://www.notion.com/help/notion-ai-faqs).
Use its contextual entry/editing pattern as inspiration; Lucidity retains the
chosen direct-to-draft, Undo and Save behavior.
