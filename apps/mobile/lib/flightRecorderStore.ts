import type { FlightRecorderStore, TurnRecord } from './flightRecorder';
import { nativeChatCache } from './nativeChatCache';

export function fileFlightRecorderStore(accountId: string): FlightRecorderStore {
  return nativeChatCache(accountId, 'lucid-flight-recorder', (value): TurnRecord[] | null =>
    Array.isArray(value) ? value.filter((row): row is TurnRecord =>
      !!row && typeof row === 'object' && typeof row.requestId === 'string' && Array.isArray(row.transitions)) : null);
}
