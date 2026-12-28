import * as React from 'react';
import { AppState } from 'react-native';
import { getDeviceInstallationProof } from '@/lib/deviceInstallationProof';
import { pairedLanEnrollmentOwner, pairedLanInput } from '@/lib/pairedLanEnrollmentOwner';
import { mobilePairedLanProvisioning } from '@/lib/pairedLanProvisioning';
import { getSharedRoomClient } from '@/lib/roomClient';
import { viewedLanConversation } from '@/lib/pairedLanViewing';
import { useComputerStore } from '@/stores/computerStore';
import { API_URL } from '@/stores/envStore';
import { installedLanReadsEnabled, installedMobileLanWriteOwner, installedPairedLanKeys } from '../modules/paired-lan';
import { version } from '../package.json';

// Well inside the last minute of a lease, when renewal starts.
const TICK_MS = 15_000;

export function usePairedLanEnrollment(accountId: string | null | undefined, deviceId: string | null,
  getToken: React.RefObject<() => Promise<string | null>>) {
  const installation = React.useRef(deviceId);
  const updateEnrollment = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    installation.current = deviceId;
    updateEnrollment.current();
  }, [deviceId]);
  // Another account never asks for the last one's conversation.
  React.useEffect(() => () => viewedLanConversation.set(undefined), [accountId]);
  React.useEffect(() => {
    const writes = !!installedMobileLanWriteOwner();
    if ((!installedLanReadsEnabled && !writes) || !accountId) return;
    const owner = pairedLanEnrollmentOwner({
      enabled: true, apiUrl: API_URL, keys: installedPairedLanKeys, accountId,
      provision: mobilePairedLanProvisioning,
      onRestored(scope) {
        if (!getSharedRoomClient()?.restorePairedLanReads(scope)) return;
        const { account, presence } = useComputerStore.getState();
        if (account === accountId && presence) useComputerStore.setState({ presence: { ...presence } });
      },
      async identity() {
        const [credential, installationProof] = await Promise.all([getToken.current(), getDeviceInstallationProof()]);
        if (credential && installationProof) return { credential, installationProof };
      },
    });
    const update = () => {
      const computer = useComputerStore.getState();
      const write = writes ? getSharedRoomClient()?.pairedCodeWriteState() : undefined;
      void owner.update(pairedLanInput({
        accountId, deviceId: installation.current, presence: computer.account === accountId ? computer.presence : null,
        online: computer.status === 'open', foreground: AppState.currentState === 'active',
        release: version, conversation: viewedLanConversation.get(),
        writeTenure: write?.scope?.accountId === accountId && write.scope.deviceId === installation.current
          ? write.tenure : undefined,
      }));
    };
    const stopComputer = useComputerStore.subscribe(update);
    const stopViewing = viewedLanConversation.subscribe(update);
    const app = AppState.addEventListener('change', update);
    const timer = setInterval(() => void owner.tick(), TICK_MS);
    updateEnrollment.current = update;
    update();
    return () => {
      updateEnrollment.current = () => {};
      clearInterval(timer);
      app.remove();
      stopViewing();
      stopComputer();
      owner.dispose();
    };
  }, [accountId, getToken]);
}
