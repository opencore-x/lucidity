import type { AttentionBoard, AttentionBoardEntry } from '@lucidity/shared';

/**
 * Publishes the attention board to the phone (#320).
 *
 * Exists to solve a boot-ordering problem: jobs are wired at startup and need something to publish
 * *to*, but the room socket doesn't exist until `startRoomClient` runs ~80 lines later. So jobs get
 * this publisher immediately and it grows a sender when the room comes up. Before `attach`, and
 * whenever the socket is down, publishing is a no-op — see the note on `RoomClientHandle.push`
 * about why a missed board heals rather than needing a queue.
 *
 * It also keeps the last board in memory, which is what a phone-initiated refresh will read so a
 * pull doesn't have to spend a model turn recomposing something that hasn't changed.
 */
export interface AttentionPublisher {
  /** Wire the room's raw sender in once the socket exists. */
  attach(send: (frame: unknown) => void): void;
  /** Compose-time is the caller's: it's when the boards were written, not when they were sent. */
  publish(boards: AttentionBoardEntry[], writtenAt?: Date): void;
  /** The last board published this process, or null. */
  latest(): AttentionBoard | null;
}

export function createAttentionPublisher(
  logger: (msg: string) => void = (m) => console.error(`[attention] ${m}`),
): AttentionPublisher {
  let send: ((frame: unknown) => void) | null = null;
  let last: AttentionBoard | null = null;

  return {
    attach(next) {
      send = next;
    },
    publish(boards, writtenAt = new Date()) {
      const clean = boards
        .map((b) => ({ ...b, text: b.text.trim() }))
        .filter((b) => b.text.length > 0);
      if (!clean.length) return;
      const frame: AttentionBoard = {
        type: 'attention_board',
        boards: clean,
        writtenAt: writtenAt.toISOString(),
      };
      last = frame;
      if (!send) {
        logger('composed boards before the room was up — not sent');
        return;
      }
      send(frame);
      logger(`pushed ${clean.length} board(s)`);
    },
    latest() {
      return last;
    },
  };
}
