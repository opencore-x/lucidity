import { createCodeTurnTrace } from '@lucidity/shared';

export const daemonCodeTrace = createCodeTurnTrace('daemon', process.env.LUCIDITY_CODE_TURN_TRACE === '1');
