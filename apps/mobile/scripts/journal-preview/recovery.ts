import * as actual from '../../lib/journal/recovery';
export type { RecoveryCapture } from '../../lib/journal/recovery';
export { recoveryCaptures, removeRecovery } from '../../lib/journal/recovery';
let failNext = false;
export function failNextRecoverySave() {
  failNext = true;
}
export const saveRecovery: typeof actual.saveRecovery = async (...args) => {
  if (failNext) {
    failNext = false;
    throw new Error('Synthetic disk failure. Keep these words open and retry.');
  }
  await actual.saveRecovery(...args);
};
