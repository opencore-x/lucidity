import { createCodeTurnTrace } from '@lucidity/shared';

export const rendererCodeTrace = createCodeTurnTrace('renderer', import.meta.env.VITE_LUCIDITY_CODE_TURN_TRACE === '1');

export function tracedReplyRequestId(messageId: string): string | undefined {
  if (!rendererCodeTrace.enabled) return undefined;
  const id = messageId.split(':', 1)[0]!;
  return rendererCodeTrace.count(id, 'submit') ? id : undefined;
}
