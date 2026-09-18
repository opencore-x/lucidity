# Notes AI editor plan

18 September 2026 · Lucidity **#451**
(`01a0b38a-94a2-7fae-af6f-2ff63b6c00b3`), child of #448.
Planning only; the compact Notes UI does not implement this feature.

## Chosen interaction

One **Ask Lucid** button opens the existing composer over the note, preferably
in an expandable bottom sheet. The current note is attached visibly. Questions
produce answers; requests to change the document update the draft. No separate
Ask/Edit modes or repeated note-access permission dialogs.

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

- Reuse `LucidComposer` and existing transport, with a document-scoped session
  instead of the general Ask or Code repository session.
- Bind replies to account/vault, note path, request ID and draft revision. A
  delayed reply must not overwrite later typing or another note/account.
- Return structured edits for the phone to apply to the current draft. Existing
  MCP `write_note` / `edit_note` mutate files directly and have no editor Undo or
  expected-revision parameter; do not use them behind an open unsaved draft.
- Undo must preserve subsequent manual edits. A blind full-document rollback is
  insufficient. Apply retries idempotently; preserve failed/conflicting proposals
  without forcing the user to lose their work.
- Keep chat and composer text when dismissing/reopening the sheet. Decide durable
  transcript storage during implementation: current `lucid-sessions.json` lives
  in the app sandbox and is lost on uninstall. Cross-device AI history is outside
  the initial feature; do not imply it exists.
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

Exercise answers versus edits, unsaved context, Undo after further typing,
duplicate replies, cancellation, interrupted streams, offline computer, note and
account switches, large files, external changes, save conflicts and Markdown
preservation. Check keyboard, accessibility, dark/light and compact layouts.

Relevant code: `components/native/LucidComposer.tsx` and its Android twin,
`hooks/useLucidAsk.tsx`, `lib/sessionStore.ts`, `app/note/[id].tsx` in mobile;
`apps/daemon/src/room/context.ts`; `packages/mcp-server/src/tools/notes.ts`.
The live task contains the full implementation scope. No Journal migration is
included; that remains #450.
