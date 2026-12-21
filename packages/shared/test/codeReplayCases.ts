export const turnId = '01900000-0000-7000-8000-000000000081';
export const pullId = '01900000-0000-7000-8000-000000000082';
export const outOfOrderDeltas = [
  { type: 'delta', requestId: turnId, seq: 1, text: 'A' },
  { type: 'delta', requestId: turnId, seq: 3, text: 'C' },
  { type: 'delta', requestId: turnId, seq: 3, text: 'C' },
  { type: 'delta', requestId: turnId, seq: 2, text: 'B' },
] as const;
