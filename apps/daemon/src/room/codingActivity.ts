import { codingActivityIsRunning, codingActivityOrder, type CodingActivitySession, type CodingActivitySnapshot } from '@lucidity/shared';

type Request = { id: string; repoId: string; workerId?: string };
const text = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\uD800-\uDFFF]/gu, '�').slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') || 'Session';

/** An explicit, bounded status feed. Prompts, tool inputs and replies never enter it. */
export class CodingActivityTracker {
  private sessions = new Map<string, CodingActivitySession>();
  private approvals = new Map<string, Set<string>>();
  private revision = 0;
  constructor(private computerId: string, private send: (snapshot: CodingActivitySnapshot) => void,
    private now: () => number = () => Math.floor(Date.now() / 1000)) {}

  begin(request: Request, title: string) {
    // A new turn supersedes a previous result in this conversation.
    for (const [id, row] of this.sessions) {
      if (row.repoId === request.repoId && row.workerId === (request.workerId ?? null)) {
        this.sessions.delete(id); this.approvals.delete(id);
      }
    }
    this.sessions.set(request.id, { id: request.id, repoId: text(request.repoId),
      workerId: request.workerId ?? null, title: text(title), phase: 'working',
      startedAt: this.now(), updatedAt: this.now() });
    while (this.sessions.size > 32) {
      const oldest = [...this.sessions.values()].sort(codingActivityOrder).at(-1)!;
      this.sessions.delete(oldest.id); this.approvals.delete(oldest.id);
    }
    this.publish();
  }

  receive(frame: unknown) {
    if (!frame || typeof frame !== 'object') return;
    const event = frame as Record<string, unknown>;
    if (typeof event.requestId !== 'string') return;
    const row = this.sessions.get(event.requestId);
    if (!row || !codingActivityIsRunning(row.phase)) return;
    // Held until a connection returns: nothing is working on it.
    if (event.type === 'queue_state' && event.waiting) {
      this.sessions.delete(row.id); this.approvals.delete(row.id);
      this.publish();
      return;
    }
    let phase = row.phase;
    if (event.type === 'approval_request' && typeof event.id === 'string') {
      const pending = this.approvals.get(row.id) ?? new Set<string>();
      pending.add(event.id); this.approvals.set(row.id, pending); phase = 'needs_input';
    } else if (event.type === 'approval_resolved' && typeof event.id === 'string') {
      this.approvals.get(row.id)?.delete(event.id);
      phase = this.approvals.get(row.id)?.size ? 'needs_input' : 'working';
    } else if (event.type === 'done') phase = 'reply_ready';
    else if (event.type === 'error') phase = 'failed';
    else if (event.type === 'cancelled') phase = 'stopped';
    else if (event.type === 'tool_call' && !this.approvals.get(row.id)?.size) {
      const name = String(event.name).toLowerCase();
      phase = event.phase === 'end' ? 'working'
        : /askuserquestion|request_user_input/.test(name) ? 'needs_input'
        : /^(read|glob|grep|search|read_file)$/.test(name) ? 'reading'
        : /^(edit|write|apply_patch|write_file)$/.test(name) ? 'editing'
        : /^(bash|shell|exec_command|terminal)$/.test(name) ? 'command' : 'working';
    }
    if (phase === row.phase) return;
    row.phase = phase; row.updatedAt = this.now();
    if (!codingActivityIsRunning(phase)) this.approvals.delete(row.id);
    this.publish();
  }

  publish() {
    for (const [id, row] of this.sessions) {
      if (!codingActivityIsRunning(row.phase) && this.now() - row.updatedAt > 120) {
        this.sessions.delete(id); this.approvals.delete(id);
      }
    }
    this.send({ type: 'coding_activity', protocol: 1, computerId: this.computerId,
      revision: ++this.revision, sessions: [...this.sessions.values()].sort(codingActivityOrder) });
  }
}
