import { LanReadGrant, PAIRED_LAN_LEASE_MS, type LanEnrollment, type LanPair } from '@lucidity/shared/paired-lan-enrollment';

export type LanHost = Readonly<{
  accountId: string; computerId: string; generation: string; protocol: number; daemonRelease: string;
}>;

/** This account's paired devices may read Settings and one requested conversation, or every current
 * one where the Mac allows that. Main is included only where the Mac already allows in-place work. */
export function authorizeLanRead(host: LanHost, allowInPlace: boolean, pair: LanPair,
  read: LanEnrollment['lease']['read'], now: number) {
  const { peer } = pair;
  if (peer.accountId !== host.accountId || peer.computerId !== host.computerId || peer.protocol !== host.protocol ||
      pair.generation !== host.generation || pair.daemonRelease !== host.daemonRelease) return;
  const scope = LanReadGrant.safeParse(read);
  if (!scope.success || (scope.data.history && !scope.data.history.workerId && !allowInPlace)) return;
  return now + PAIRED_LAN_LEASE_MS;
}
