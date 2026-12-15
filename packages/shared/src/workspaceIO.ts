import { z } from 'zod';

const file = { path: z.string().min(1).max(4096) };
const version = z.string().regex(/^[a-f0-9]{64}$/);
const terminal = { kind: z.enum(['shell', 'run']).default('shell') };
const dimensions = { cols: z.number().int().min(2).max(500), rows: z.number().int().min(1).max(300) };
/** Clients supply allowlist IDs, never roots or executable filesystem paths. */
export const WorkspaceIOCommandSchema = z.object({
  repoId: z.string().min(1).max(1000), workerId: z.uuidv7().optional(), checkout: z.boolean().optional(),
  operation: z.discriminatedUnion('action', [
    z.object({ action: z.literal('info') }),
    z.object({ action: z.literal('files') }),
    z.object({ action: z.literal('read'), ...file, format: z.enum(['text', 'image']).optional() }),
    z.object({ action: z.literal('save'), ...file, text: z.string().max(2 * 1024 * 1024), version }),
    z.object({ action: z.literal('createFile'), ...file }),
    z.object({ action: z.literal('createFolder'), ...file }),
    z.object({ action: z.literal('renameFile'), ...file, next: file.path }),
    z.object({ action: z.literal('deleteFile'), ...file, version }),
    z.object({ action: z.literal('restoreFile'), recoveryId: z.uuid() }),
    z.object({ action: z.literal('search'), query: z.string().max(500) }),
    z.object({ action: z.literal('changes') }),
    z.object({ action: z.literal('diff'), ...file, committed: z.boolean().optional() }),
    z.object({ action: z.literal('commit'), message: z.string().trim().min(1).max(10000), files: z.array(file.path).min(1).max(300) }),
    z.object({ action: z.literal('push') }),
    z.object({ action: z.literal('pullRequest'), title: z.string().trim().min(1).max(256), body: z.string().max(100000), base: z.string().trim().min(1).max(256) }),
    z.object({ action: z.literal('runSettings'), command: z.string().max(2000) }),
    z.object({ action: z.literal('terminalOpen'), ...terminal, ...dimensions }),
    z.object({ action: z.literal('terminalRead'), ...terminal, generation: z.string().max(100).optional(), cursor: z.number().int().nonnegative().optional() }),
    z.object({ action: z.literal('terminalWrite'), ...terminal, generation: z.string().min(1).max(100), data: z.string().max(64000) }),
    z.object({ action: z.literal('terminalResize'), ...terminal, ...dimensions, generation: z.string().min(1).max(100) }),
    z.object({ action: z.literal('terminalRestart'), ...dimensions }),
    z.object({ action: z.literal('run') }),
    z.object({ action: z.literal('stopRun') }),
    z.object({ action: z.literal('shellStart'), id: z.uuidv7(), command: z.string().trim().min(1).max(10000), expectedRevision: z.string().max(128).optional() }),
    z.object({ action: z.literal('shellReceipt'), id: z.uuidv7(), command: z.string().trim().min(1).max(10000), expectedRevision: z.string().max(128) }),
    z.object({ action: z.literal('shellList') }),
    z.object({ action: z.literal('shellStop'), id: z.uuidv7() }),
  ]),
}).refine((command) => command.workerId ? !command.checkout : command.checkout === true,
  'Select a registered worktree or Main checkout.');
export type WorkspaceIOCommand = z.infer<typeof WorkspaceIOCommandSchema>;
export type WorkspaceIOOperation = WorkspaceIOCommand['operation'];
export const WORKSPACE_IO_READ_ACTIONS: ReadonlySet<string> = new Set(['info', 'files', 'read', 'search', 'changes', 'diff', 'terminalRead', 'shellList', 'shellReceipt']);
export const ShellCommandSchema = z.object({
  id: z.uuidv7(), command: z.string(), output: z.string(),
  state: z.enum(['running', 'stopping', 'done', 'failed', 'cancelled', 'interrupted']),
  startedAt: z.number(), finishedAt: z.number().optional(), exitCode: z.number().nullable().optional(),
  truncated: z.boolean(),
});
export type ShellCommand = z.infer<typeof ShellCommandSchema>;
export const ShellReceiptSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('missing'), id: z.uuidv7(), revision: z.string() }),
  z.object({ state: z.literal('recorded'), id: z.uuidv7(), revision: z.string(), command: ShellCommandSchema }),
  z.object({ state: z.enum(['conflict', 'unavailable']), id: z.uuidv7(), revision: z.string() }),
]);
export type ShellReceipt = z.infer<typeof ShellReceiptSchema>;
export interface ImagePreview { path: string; dataUrl: string; }
export interface TerminalOutput {
  output: string; running: boolean; exitCode?: number;
  generation: string; cursor: number; reset: boolean; truncated: boolean;
}
