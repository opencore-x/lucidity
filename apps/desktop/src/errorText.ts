export const CONTROL_UNAVAILABLE_MESSAGE = 'The connection changed. Your action was not sent. Please try again.';
const oldControlInstructions = new Set([
  'Choose “Use on this device” before making changes.',
  'Choose “Use on this device” before changing computer settings.',
  'This device is observing. Choose Use here before controlling AI work.',
]);

/** Electron's transport wrapper is diagnostic detail, not the user message. */
export function errorText(error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:[\w.]*Error: )?/, '',
  );
  return oldControlInstructions.has(message) ? CONTROL_UNAVAILABLE_MESSAGE : message;
}
