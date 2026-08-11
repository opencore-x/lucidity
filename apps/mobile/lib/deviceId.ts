import * as SecureStore from 'expo-secure-store';
import { uuidv7 } from 'uuidv7';

const KEY = 'lucid.device-id';

let cached: string | null = null;
let inFlight: Promise<string> | null = null;

/**
 * A stable id for this install, minted on first use and kept in the keychain.
 *
 * The room pairs exactly one phone per user, so the relay has to tell "my own socket is
 * reconnecting" apart from "a second device just showed up" — this is what it compares (#221).
 * It has to survive relaunches: a per-launch id would make the app's own leftover socket look
 * like another device after a kill that never sent a FIN, and the relaunched app would park
 * itself out of its own room.
 *
 * Not a secret and not an identity — the keychain is just the storage that persists. A failed
 * read/write degrades to a memory-only id for this launch, which costs the storm protection
 * across a relaunch and nothing else, so it never blocks connecting.
 */
export async function getDeviceId(): Promise<string> {
  if (cached) return cached;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const stored = await SecureStore.getItemAsync(KEY);
      if (stored) return stored;
    } catch {
      // keychain unavailable — fall through and mint one for this launch
    }
    const fresh = uuidv7();
    try {
      await SecureStore.setItemAsync(KEY, fresh);
    } catch {
      // ditto: better an ephemeral id than no connection
    }
    return fresh;
  })();
  try {
    cached = await inFlight;
    return cached;
  } finally {
    inFlight = null;
  }
}
