# @lucidity/notes

The filesystem layer for Lucidity's **files-as-truth** markdown vault — "basically
Obsidian, but Lucid and Claude Code read/write the same `.md` folder next to your
tasks." Node-only (uses `node:fs`), kept out of the mobile-facing `@lucidity/shared`
(which holds only the pure frontmatter util this package reuses).

## API

```ts
import {
  resolveInVault, listNotes, readNote, writeNote, editNote, searchNotes,
  readNotesContext, notePart, listNoteChanges, readNoteChange, undoNoteChange,
} from '@lucidity/notes';
```

- `resolveInVault(root, rel)` — the security boundary: rejects absolute paths, `..`
  traversal, and non-`.md` files. Every read/write goes through it.
- `listNotes(root, { folder?, limit? })` — most-recent first; skips hidden dirs
  (`.obsidian`, `.git`, `.trash`) and symlinks.
- `readNote(root, rel)` / `writeNote(root, rel, content, mode)` — `mode` is
  `'create'` (default, no clobber) | `'append'` | `'overwrite'`; all writes are
  **atomic** (temp file + rename).
- `readNote` returns `revision`, the SHA-256 of the whole file (the same one note
  citations carry). `writeNote` / `editNote` take `{ expectedRevision, historyDir }`.
- `notePart(content, { heading?, startLine?, endLine? })`: one ATX heading section or
  a line range, bytes unchanged.
- `searchNotes(root, query, { limit? })` — naive case-insensitive substring (no index).
- `readNotesContext(root, { limit?, maxBytes? })` — bounded recent-notes digest for
  prompts.

## Turning notes on

### In an MCP client (Claude Desktop / Claude Code)

The MCP server exposes the note tools when
`LUCIDITY_NOTES_PATH` points at your vault. Example Claude Desktop entry:

```json
{
  "mcpServers": {
    "lucidity": {
      "command": "node",
      "args": ["/path/to/lucidity/packages/mcp-server/dist/index.js"],
      "env": {
        "LUCIDITY_API_KEY": "luc_...",
        "LUCIDITY_NOTES_PATH": "~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Notes"
      }
    }
  }
}
```

If `LUCIDITY_NOTES_PATH` is unset the note tools return a friendly message and the
task tools keep working.

### In the daemon (Lucid's briefings/weekly/chat)

Add `notesPath` to `~/.lucidity/config.json` (distinct from `vaultPath`, which is
Lucid's own memory):

```json
{ "notesPath": "~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Notes" }
```

Lucid then weaves a bounded recent-notes digest into briefings, weekly reviews, and
chat. Verify with `lucidity --run-now briefing`.

## Safety & undo

A write or edit that passes `expectedRevision` is rejected when the file no longer
matches it. Without one, calls behave as before.

The MCP note tools also save the previous version of every existing note they
change, in `~/.lucidity/note-history` on that computer (outside the vault, last 20
per note, no age limit, so versions of a deleted note remain there). `undo_note`
reverses one change and keeps later edits; when a later edit touches the same lines
it writes nothing, and `note_history` returns the old text to apply by hand. History
is keyed by path, so after a rename look it up under the old one.

Writes that keep history take a lock through `node:sqlite`, so the note tools need
Node 22.13 or newer to change a note, the version the published package requires.
When the lock or history cannot be set up, a new note is still written but an
existing one is left unchanged.

Edits made in other apps or on the phone are not in that history. For those the
backstop is still **iCloud file versions** and **Time Machine**. Git is **not** a
product requirement.

For power users / dogfooding, an optional git snapshot adds explicit restore points.
Keep the git dir **outside** iCloud so `.git` never syncs:

```sh
VAULT="$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Notes"
git --git-dir="$HOME/.lucidity/vault-backup.git" --work-tree="$VAULT" init
# skip Obsidian churn + large binaries
printf '.obsidian/\n.trash/\n*.wav\n*.mp3\n*.mov\n' > "$HOME/.lucidity/vault-backup.git/info/exclude"
git --git-dir="$HOME/.lucidity/vault-backup.git" --work-tree="$VAULT" add -A
git --git-dir="$HOME/.lucidity/vault-backup.git" --work-tree="$VAULT" commit -m "snapshot"
```

Run the last two lines on a cron (or before agent sessions) for restore points.
