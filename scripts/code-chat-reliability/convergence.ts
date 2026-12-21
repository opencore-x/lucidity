import type { Workspace } from '../../apps/desktop/src/protocol.js';
import type { Mark } from './report.js';

type ProjectionWorkspace = Pick<Workspace, 'id' | 'messages' | 'reviewRequestId'>;
type ProjectionView = { workspaces: readonly ProjectionWorkspace[] };

export type Turn = { requestId: string; workspaceId: string; prompt: string };
export type DurableState = {
  state: string;
  eventCursor: number;
  terminalType: string | null;
  terminalCode: string | null;
};

export function inspectProjection(workspace: Pick<Workspace, 'messages' | 'reviewRequestId'> | undefined,
  turn: Turn, requireReview: boolean) {
  const prompts = workspace?.messages.filter(message => message.id === `${turn.requestId}:user`) ?? [];
  const replies = workspace?.messages.filter(message => message.id === `${turn.requestId}:reply`) ?? [];
  const promptTextMatches = prompts.some(message => message.text === turn.prompt);
  const terminalReplyMatches = replies.some(message => message.text === 'Fixture reply' && !message.live);
  const reviewMatches = workspace?.reviewRequestId === turn.requestId;
  return {
    workspacePresent: !!workspace,
    promptPresent: prompts.length > 0,
    promptTextMatches,
    replyPresent: replies.length > 0,
    // null distinguishes an absent reply from a present reply with no live flag.
    replyLive: replies.length ? replies.some(message => !!message.live) : null,
    replyTextMatches: replies.some(message => message.text === 'Fixture reply'),
    terminalReplyMatches,
    reviewMatches,
    converged: promptTextMatches && (requireReview ? reviewMatches : terminalReplyMatches),
  };
}

export function diagnoseTurn(turn: Turn, views: { sender?: ProjectionView; observer?: ProjectionView },
  requireReview: boolean, marks: Mark[], durableState: DurableState | null) {
  const peers = (['sender', 'observer'] as const).map(peer => {
    const workspace = views[peer]?.workspaces.find(row => row.id === turn.workspaceId);
    const seen = (suffix: string) => marks.some(mark => mark.id === turn.requestId && mark.stage === peer + suffix);
    return { peer, ...inspectProjection(workspace, turn, requireReview),
      priorDeltaProjection: seen('Delta'), priorTerminalProjection: seen('Terminal') };
  });
  return { requestId: turn.requestId, requireReview, peers, durableState };
}
