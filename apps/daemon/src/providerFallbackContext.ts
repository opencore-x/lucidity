import { decodeSession, type ExecutorRunInput } from '@lucidity/runtime';
import { conversationKey, type RuntimeStore } from './runtimeStore.js';

function sameSession(left: unknown, right: string): boolean {
  if (typeof left !== 'string') return false;
  try {
    const a = decodeSession(left), b = decodeSession(right);
    return a.provider === b.provider && a.id === b.id;
  } catch { return false; }
}

/** Follow the requested session's receipts, never other chats that share the Ask lane. */
export function providerFallbackContext(store: RuntimeStore, input: ExecutorRunInput): string | undefined {
  if (!input.requestId || !input.resume) return;
  const current = store.command(input.requestId);
  if (!current || (current.kind !== 'code' && current.kind !== 'ask')) return;
  if (current.prompt.trim().startsWith('/')) return;
  const history = store.commands(conversationKey(current), { before: current.id, limit: 1000 });
  const blocks: string[] = [];
  let session = input.resume;
  let rooted = false;
  for (const { request, state } of history.reverse()) {
    if (request.kind !== current.kind || (request.kind !== 'code' && request.kind !== 'ask')) continue;
    const hasSession = state.frames.some(frame => typeof frame.sessionId === 'string');
    if (!state.frames.some(frame => sameSession(frame.sessionId, session)) &&
      (hasSession || !sameSession(request.resume, session))) continue;
    if (!state.exists || !state.frames.length) return;
    const final = [...state.frames].reverse().find(frame => frame.type === 'done' || frame.kind === 'ask');
    const text = typeof final?.text === 'string' ? final.text : state.frames
      .filter(frame => frame.type === 'delta' && typeof frame.text === 'string').map(frame => frame.text).join('');
    const tools = state.frames.filter(frame => frame.type === 'tool_call' && frame.phase === 'start')
      .map(frame => frame.name);
    const corrections = Object.values(store.get<Record<string, string>>('overview-steering', request.id) ?? {});
    blocks.unshift(JSON.stringify({ user: request.prompt, corrections, assistant: text, tools,
      ...(request.images?.length ? { omittedImages: request.images.length } : {}),
      outcome: final ? 'completed' : 'incomplete; actions may already have happened' }));
    if (!request.resume) {
      if (request.handoff?.transcript) blocks.unshift(request.handoff.transcript);
      rooted = true;
      break;
    }
    session = request.resume;
  }
  // Imported/native-only history cannot be reconstructed from a partial local chain.
  if (!rooted || !blocks.length) return;
  const transcript = blocks.join('\n\n');
  return transcript.length > 100_000 ? `[Earlier conversation omitted]\n${transcript.slice(-100_000)}` : transcript;
}
