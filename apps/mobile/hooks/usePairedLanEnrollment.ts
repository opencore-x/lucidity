import * as React from 'react';
import { AppState } from 'react-native';
import { getDeviceInstallationProof } from '@/lib/deviceInstallationProof';
import { pairedLanEnrollmentOwner, pairedLanInput } from '@/lib/pairedLanEnrollmentOwner';
import { mobilePairedLanProvisioning } from '@/lib/pairedLanProvisioning';
import { viewedLanConversation } from '@/lib/pairedLanViewing';
import { useComputerStore } from '@/stores/computerStore';
import { API_URL } from '@/stores/envStore';
import { installedLanReadsEnabled, installedPairedLanKeys } from '../modules/paired-lan';
import { version } from '../package.json';

// Well inside the last minute of a lease, when renewal starts.
const TICK_MS = 15_000;

export function usePairedLanEnrollment(accountId: string | null | undefined, deviceId: string | null,
  getToken: React.RefObject<() => Promise<string | null>>) {
  // Another account never asks for the last one's conversation.
  React.useEffect(() => () => viewedLanConversation.set(undefined), [accountId]);
  React.useEffect(() => {
    if (!installedLanReadsEnabled || !accountId) return;
    const owner = pairedLanEnrollmentOwner({
      enabled: installedLanReadsEnabled, apiUrl: API_URL, keys: installedPairedLanKeys,
      provision: mobilePairedLanProvisioning,
      async identity() {
        const [credential, installationProof] = await Promise.all([getToken.current(), getDeviceInstallationProof()]);
        if (credential && installationProof) return { credential, installationProof };
      },
    });
    const update = () => {
      const computer = useComputerStore.getState();
      void owner.update(pairedLanInput({
        accountId, deviceId, presence: computer.account === accountId ? computer.presence : null,
        online: computer.status === 'open', foreground: AppState.currentState === 'active',
        release: version, conversation: viewedLanConversation.get(),
      }));
    };
    const stopComputer = useComputerStore.subscribe(update);
    const stopViewing = viewedLanConversation.subscribe(update);
    const app = AppState.addEventListener('change', update);
    const timer = setInterval(() => void owner.tick(), TICK_MS);
    update();
    return () => {
      clearInterval(timer);
      app.remove();
      stopViewing();
      stopComputer();
      owner.dispose();
    };
  }, [accountId, deviceId, getToken]);
}
