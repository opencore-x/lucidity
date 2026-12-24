import { useState } from 'react';
import { Hammer } from 'lucide-react';
import { DEFAULT_BATCH_INSTRUCTIONS } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { visibleQueue } from '../src/queueOrder';
import { Modal } from './ui';

export function batchChipLabel(workspace: Pick<Workspace, 'batch' | 'queue'> & Partial<Pick<Workspace, 'queuePaused' | 'reviewRequestId'>>): string | undefined {
  if (!workspace.batch?.on) return undefined;
  return `Batch mode on · ${visibleQueue(workspace).length} queued`;
}

/** Batch mode reaches the agent through its standing instructions, so the chat never shows
 * them. This chip is where the owner sees that it is on and reads exactly what was said. */
export function BatchChip({ workspace, instructions }: { workspace: Workspace; instructions?: string }) {
  const [open, setOpen] = useState(false);
  const label = batchChipLabel(workspace);
  if (!label) return null;
  return <>
    <button type="button" className="batch-chip" aria-haspopup="dialog" title="Show batch instructions" onClick={() => setOpen(true)}>
      <Hammer size={12} aria-hidden="true" />{label}
    </button>
    {open && <Modal title="Batch mode instructions" className="batch-instructions" onClose={() => setOpen(false)}
      footer={<button className="primary-button" onClick={() => setOpen(false)}>Done</button>}>
      <p className="batch-instructions-source">{workspace.batch?.mode === 'on' ? 'You turned batch mode on for this batch.'
        : 'Batch mode turned on because messages are queued.'} The agent receives this with each turn until the queue is empty. Edit the wording in Settings › Computer.</p>
      <p className="batch-instructions-text">{instructions ?? DEFAULT_BATCH_INSTRUCTIONS}</p>
    </Modal>}
  </>;
}
