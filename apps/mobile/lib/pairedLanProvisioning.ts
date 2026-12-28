import * as SecureStore from 'expo-secure-store';
import { pairedLanClientEnrollment } from '@lucidity/shared/paired-lan-client-enrollment';
import { pairedLanClientStore } from '@lucidity/shared/paired-lan-client-store';
import { offlineLanSelection, parseStoredLanEnrollment, stampLanEnrollment, type LanLeaseClock } from './pairedLanOfflineEnrollment';

const storageKey = 'lucidity.paired-lan.selection.v1';
const access = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
// An old account can still be retiring its record when the next owner starts.
let storageQueue: Promise<unknown> = Promise.resolve();
function inStorageOrder<T>(operation: () => Promise<T>) {
  const result = storageQueue.then(operation);
  storageQueue = result.catch(() => {});
  return result;
}

/** Constructed once by the native enrollment owner, after sign-in and LAN consent.
 * The storage value contains public certificates and key handles, never private keys. */
export function mobilePairedLanProvisioning(
  options: Omit<Parameters<typeof pairedLanClientEnrollment>[0], 'protectedClient'> &
    Pick<Parameters<typeof pairedLanClientStore>[0], 'native'> & {
      leaseClock?(): LanLeaseClock | null | undefined;
    },
) {
  const now = options.now ?? Date.now;
  const clock = () => options.leaseClock?.();
  const read = () => SecureStore.getItemAsync(storageKey, access);
  let checkpoint: ReturnType<typeof stampLanEnrollment>;
  const protectedClient = pairedLanClientStore({
    current: options.current,
    native: {
      ...options.native,
      async installIdentity(revision, handle, enrollment) {
        const installed = await options.native.installIdentity(revision, handle, enrollment);
        checkpoint = installed ? stampLanEnrollment(enrollment.lease.id, clock(), now()) : undefined;
        return installed;
      },
    },
    now: options.now,
    storage: {
      async read() {
        const value = await read();
        if (!value) return value;
        const { mobileClock: _checkpoint, ...record } = JSON.parse(value);
        return JSON.stringify(record);
      },
      async write(value) {
        const previous = parseStoredLanEnrollment(await read());
        const next = parseStoredLanEnrollment(value);
        const id = next?.active?.enrollment.lease.id;
        const mobileClock = id && checkpoint?.leaseId === id ? checkpoint
          : id && previous?.mobileClock?.leaseId === id ? previous.mobileClock : undefined;
        checkpoint = undefined;
        await SecureStore.setItemAsync(storageKey, JSON.stringify({ ...JSON.parse(value), mobileClock }), access);
      },
    },
  });
  let renewingRestoredLease = false;
  const enrollment = pairedLanClientEnrollment({ ...options, protectedClient: {
    ...protectedClient,
    load: revision => renewingRestoredLease ? Promise.resolve(undefined) : inStorageOrder(() => protectedClient.load(revision)),
    install: (...args) => inStorageOrder(() => protectedClient.install(...args)),
    withdraw: (...args) => inStorageOrder(() => protectedClient.withdraw(...args)),
    revoke: (...args) => inStorageOrder(() => protectedClient.revoke(...args)),
  } });
  function retireStored(accountId: string, handle?: string) {
    return inStorageOrder(async () => {
      const active = parseStoredLanEnrollment(await read())?.active;
      if (active?.enrollment.pair.peer.accountId === accountId && (!handle || active.handle === handle))
        await protectedClient.withdraw('retired', active.handle);
    });
  }
  return {
    ...enrollment,
    async renew() {
      renewingRestoredLease = true;
      try { await enrollment.refresh(); } finally { renewingRestoredLease = false; }
    },
    restore: () => inStorageOrder(async () => offlineLanSelection(await read(), clock, now, (accountId, handle) => {
      void retireStored(accountId, handle).catch(() => {});
    })),
    retireStored,
  };
}
