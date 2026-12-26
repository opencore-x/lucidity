import * as SecureStore from 'expo-secure-store';
import { pairedLanClientEnrollment } from '@lucidity/shared/paired-lan-client-enrollment';
import { pairedLanClientStore } from '@lucidity/shared/paired-lan-client-store';

const storageKey = 'lucidity.paired-lan.selection.v1';
const access = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** Constructed once by the native enrollment owner, after sign-in and LAN consent.
 * The storage value contains public certificates and key handles, never private keys. */
export function mobilePairedLanProvisioning(
  options: Omit<Parameters<typeof pairedLanClientEnrollment>[0], 'protectedClient'> &
    Pick<Parameters<typeof pairedLanClientStore>[0], 'native'>,
) {
  const protectedClient = pairedLanClientStore({
    current: options.current,
    native: options.native,
    now: options.now,
    storage: {
      read: () => SecureStore.getItemAsync(storageKey, access),
      write: value => SecureStore.setItemAsync(storageKey, value, access),
    },
  });
  return pairedLanClientEnrollment({ ...options, protectedClient });
}
