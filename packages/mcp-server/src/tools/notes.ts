import { RECALL_OUTPUT_GUIDANCE } from '@lucidity/runtime';
import { recallRequest } from './recall.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  listNotes,
  readNote,
  writeNote,
  editNote,
  searchNotes,
  notePart,
  listNoteChanges,
  readNoteChange,
  undoNoteChange,
  type NoteWrite,
} from '@lucidity/notes';

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

/** Resolved vault path from env, or null when notes aren't configured. */
function getVaultPath(): string | null {
  const p = process.env['LUCIDITY_NOTES_PATH'];
  return p && p.trim() ? expandHome(p.trim()) : null;
}

/** Previous versions stay on this computer, outside the synced vault. */
function historyDir(): string {
  const p = process.env['LUCIDITY_NOTE_HISTORY_DIR']?.trim();
  return p ? expandHome(p) : join(homedir(), '.lucidity', 'note-history');
}

const expectedRevision = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional()
  .describe(
    'revision from read_note or the last write. If the note differs now, nothing is written. Pass it whenever the change depends on what you read.',
  );

function text(body: string, isError = false) {
  return { content: [{ type: 'text' as const, text: body }], isError };
}

function written(summary: string, note: NoteWrite) {
  const saved = note.changeId
    ? ` Previous version saved as change ${note.changeId} (undo_note reverses it).`
    : '';
  return {
    ...text(`${summary} Revision: ${note.revision}.${saved}`),
    structuredContent: {
      path: note.path,
      revision: note.revision,
      ...(note.changeId ? { change: note.changeId } : {}),
    },
  };
}

/**
 * Runs `fn` against the configured vault, turning a missing config or any
 * filesystem/validation error into an MCP tool error rather than crashing
 * the server — so the task tools keep working even when notes aren't set up.
 */
async function withVault(fn: (root: string) => string | ReturnType<typeof text> | Promise<string | ReturnType<typeof text>>) {
  const root = getVaultPath();
  if (!root) {
    return text(
      'Notes are not configured. Set the LUCIDITY_NOTES_PATH environment variable ' +
        'to your markdown vault folder and restart the MCP server.',
      true,
    );
  }
  try {
    const result = await fn(root);
    return typeof result === 'string' ? text(result) : result;
  } catch (err) {
    return text(`Error: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

const NoteSourceResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available'), document: z.object({ id: z.string(), revision: z.string(),
    href: z.string().optional(), kind: z.literal('note'), authority: z.literal('original'), text: z.string() }) }),
  z.object({ status: z.enum(['changed', 'unavailable']), message: z.string() }),
]);
async function noteSource(root: string, note: ReturnType<typeof readNote>) {
  const unavailable = (message: string) => ({ status: 'unavailable' as const, message });
  if (!process.env.LUCIDITY_RECALL_CONFIG_PATH?.trim())
    return unavailable('Canonical citations require private recall on the paired computer.');
  try {
    const { revision } = note;
    const response = NoteSourceResponse.parse(await recallRequest({ action: 'note-source', path: note.path, revision, vaultPath: root }));
    if (response.status !== 'available') return response;
    const { document } = response;
    if (document.revision !== revision || document.text !== note.content)
      return { status: 'changed' as const, message: 'The note changed during citation lookup. Read it again for a current citation.' };
    if (!document.href) return unavailable('The paired computer could not supply a canonical source link.');
    return { status: 'available' as const, id: document.id, revision, href: document.href, kind: document.kind, authority: document.authority };
  } catch (error) { return unavailable(error instanceof Error ? error.message : 'Note citation is unavailable.'); }
}

export function registerNoteTools(server: McpServer) {
  server.tool(
    'list_notes',
    'List markdown notes in the vault (most recently modified first). Returns vault-relative paths for use with read_note / write_note.',
    {
      folder: z
        .string()
        .optional()
        .describe('Limit to a subfolder (relative to the vault root)'),
      limit: z.number().optional().describe('Max notes to return (default 50)'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ folder, limit }) =>
      withVault((root) => {
        const notes = listNotes(root, { folder, limit });
        if (notes.length === 0) return 'No notes found.';
        return notes
          .map((n) => `- ${n.title} — ${n.path} (modified ${n.mtime})`)
          .join('\n');
      }),
  );

  server.tool(
    'read_note',
    'Read a note by its vault-relative path. Returns the note, its whole-file revision, and canonical source id, revision and href when private recall is available. Pass heading or startLine/endLine to read part of a long note; revision and citation still describe the whole file, and a partial read is never the content for a write_note overwrite. Citation status reports changed or unavailable sources; never invent a missing link. ' + RECALL_OUTPUT_GUIDANCE,
    {
      path: z
        .string()
        .describe(
          'Note path relative to the vault root (e.g. "Projects/ideas.md")',
        ),
      heading: z
        .string()
        .min(1)
        .optional()
        .describe(
          'Read one section: heading text, with or without its # marks. Includes subsections.',
        ),
      startLine: z.number().int().min(1).optional().describe('First line, 1-based'),
      endLine: z.number().int().min(1).optional().describe('Last line, inclusive'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ path, heading, startLine, endLine }) =>
      withVault(async (root) => {
        const note = readNote(root, path);
        const part =
          heading !== undefined || startLine !== undefined || endLine !== undefined
            ? notePart(note.content, { heading, startLine, endLine })
            : undefined;
        const content = part?.content ?? note.content;
        const range = part && {
          startLine: part.startLine,
          endLine: part.endLine,
          totalLines: part.totalLines,
          ...(part.heading !== undefined ? { heading: part.heading } : {}),
        };
        const partial = part
          ? `Part of the note only: lines ${part.startLine}-${part.endLine} of ${part.totalLines}.\n\n`
          : '';
        const source = await noteSource(root, note);
        const citation = source.status === 'available'
          ? `[Source](${source.href}) (id: ${source.id}, revision: ${source.revision}, original note)`
          : `Citation ${source.status}: ${source.message}`;
        return { ...text(`# ${note.title}\n(${note.path}, modified ${note.mtime}, revision ${note.revision})\n\n${partial}${content}\n\n${citation}`),
          structuredContent: { path: note.path, title: note.title, mtime: note.mtime, revision: note.revision, content,
            ...(range ? { range } : {}), source } };
      }),
  );

  server.tool(
    'search_notes',
    'Search notes by keyword (naive case-insensitive substring over filenames and bodies).',
    {
      query: z.string().describe('Text to search for'),
      limit: z.number().optional().describe('Max results (default 20)'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ query, limit }) =>
      withVault((root) => {
        const hits = searchNotes(root, query, { limit });
        if (hits.length === 0) return `No matches for "${query}".`;
        return hits
          .map((h) => `- ${h.path}${h.line ? `:${h.line}` : ''} — ${h.snippet}`)
          .join('\n');
      }),
  );

  server.tool(
    'write_note',
    'Create or update a note. mode "create" (default) refuses to overwrite an existing note; "append" adds to the end (creating it if absent); "overwrite" replaces it. Prefer "append" or edit_note for changing an existing note, and pass expectedRevision before an overwrite. Changes to an existing note save its previous version for undo_note.',
    {
      path: z
        .string()
        .describe('Note path relative to the vault root (must end in .md)'),
      content: z.string().describe('Markdown content to write'),
      mode: z
        .enum(['create', 'append', 'overwrite'])
        .optional()
        .describe('Write mode (default: create)'),
      expectedRevision,
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ path, content, mode, expectedRevision }) =>
      withVault((root) => {
        const note = writeNote(root, path, content, mode ?? 'create', {
          expectedRevision,
          historyDir: historyDir(),
        });
        return written(`Wrote ${note.path} (${mode ?? 'create'}).`, note);
      }),
  );

  server.tool(
    'edit_note',
    'Surgically edit an existing note: replace an exact string with another, leaving the rest of the file untouched. Prefer this over write_note "overwrite" for changing part of a note, since overwrite rewrites the whole file. oldString must occur exactly once (include surrounding context to make it unique) unless replaceAll is true. Saves the previous version for undo_note.',
    {
      path: z
        .string()
        .describe('Note path relative to the vault root (must end in .md)'),
      oldString: z
        .string()
        .describe(
          'Exact text to replace (must be unique in the note unless replaceAll)',
        ),
      newString: z.string().describe('Replacement text'),
      replaceAll: z
        .boolean()
        .optional()
        .describe('Replace every occurrence of oldString (default: false)'),
      expectedRevision,
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ path, oldString, newString, replaceAll, expectedRevision }) =>
      withVault((root) => {
        const note = editNote(
          root,
          path,
          oldString,
          newString,
          replaceAll ?? false,
          { expectedRevision, historyDir: historyDir() },
        );
        return written(`Edited ${note.path}.`, note);
      }),
  );

  server.tool(
    'note_history',
    'Previous versions saved when note tools on this computer changed a note, newest first (the last 20 per note). Pass change to read the note as it was before that change. Edits made in other apps or on other devices are not listed. History is not a citation source.',
    {
      path: z.string().describe('Note path relative to the vault root'),
      change: z.string().optional().describe('Change id to read the previous version of'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ path, change }) =>
      withVault((root) => {
        if (change) {
          const saved = readNoteChange(root, path, historyDir(), change);
          return {
            ...text(`Before change ${saved.id} (${saved.operation}, ${saved.at}), revision ${saved.previousRevision}:\n\n${saved.previousContent}`),
            structuredContent: { path, ...saved },
          };
        }
        const changes = listNoteChanges(root, path, historyDir());
        if (changes.length === 0) return `No saved changes for ${path}.`;
        return changes
          .map((c) => `- ${c.id} ${c.operation} at ${c.at}, revision ${c.previousRevision} -> ${c.revision}`)
          .join('\n');
      }),
  );

  server.tool(
    'undo_note',
    'Reverse one saved change to a note while keeping edits made after it. If a later edit touches the same lines nothing is written; read the previous version with note_history and apply what is needed with edit_note. The undo is saved as a change too. It never deletes a note.',
    {
      path: z.string().describe('Note path relative to the vault root'),
      change: z.string().describe('Change id from write_note, edit_note or note_history'),
      expectedRevision,
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ path, change, expectedRevision }) =>
      withVault((root) => {
        const note = undoNoteChange(root, path, change, {
          expectedRevision,
          historyDir: historyDir(),
        });
        return written(
          note.changeId
            ? `Undid change ${change} in ${note.path}.`
            : `Change ${change} is already undone in ${note.path}. Nothing was written.`,
          note,
        );
      }),
  );
}
