import { uuidv7 } from 'uuidv7';
import type { DayPlanningContext } from '@lucidity/shared';
import { getSharedRoomClient } from './roomClient';

export function requirePlanningComputer() {
  const client = getSharedRoomClient();
  if (!client) throw new Error('Connect Lucid on your computer to review this plan. Your words are saved.');
  const availability = client.availability('day-plan');
  if (!availability.canSend) throw new Error(`${availability.title}. ${availability.detail}`);
  return client;
}
export function thinkAboutDay(text: string, context: DayPlanningContext, signal: AbortSignal): Promise<unknown> {
  const client = requirePlanningComputer();
  if (signal.aborted) throw new Error('Review stopped. Your words are saved.');
  return new Promise((resolve, reject) => {
    const id = uuidv7();
    let settled = false;
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (error) { client.stop(id); reject(error); } else resolve(result);
    };
    const abort = () => finish(new Error('Review stopped. Your words are saved.'));
    const timer = setTimeout(() => finish(new Error('Lucid took too long to review. Your words are saved; try again.')), 130_000);
    signal.addEventListener('abort', abort, { once: true });
    client.planDay(id, text, context, {
      onDelta: () => {},
      onDone: (output) => {
        try { finish(undefined, JSON.parse(output)); }
        catch { finish(new Error('Could not read Lucid’s plan. Your words are saved; try again.')); }
      },
      onError: (message) => finish(new Error(message)),
      onCancelled: abort,
      onGaveUp: () => finish(new Error('The review was interrupted. Your words are saved; try again.')),
      onInterrupted: () => {
        if (!client.availability('day-plan').canSend)
          finish(new Error('The computer connection was interrupted. Your words are saved; try again.'));
      },
    });
  });
}
