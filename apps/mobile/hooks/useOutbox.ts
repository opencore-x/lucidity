import * as React from 'react';
import { AppState } from 'react-native';
import type { Availability, ComputerProvider } from '@lucidity/shared';
import { OutboxRunner, type Attempt, type OutboxItem } from '@/lib/outbox';
import { isPhoto, transferAttachment, withUploadIds } from '@/lib/outboxTransfer';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';
import { useOutboxStore } from '@/stores/outboxStore';

/** Connection trouble clears by itself, so a message can wait for it. Other blocks need the user. */
export const queuesFor = (available: Availability) =>
  ['network', 'checking', 'offline'].includes(available.state);

function waitingFor(available: Availability) {
  if (available.state === 'offline')
    return `Sends when ${useComputerStore.getState().presence?.computer?.name ?? 'your computer'} is back`;
  if (available.state === 'network') return 'Sends when your connection is back';
  if (available.state === 'checking') return 'Connecting…';
  return available.title;
}

function readiness(item: OutboxItem, provider?: ComputerProvider) {
  const wait = (note?: string) => ({ ready: false, note });
  const client = getSharedRoomClient();
  if (!client || AppState.currentState !== 'active') return wait(item.note);
  if (useComputerStore.getState().presence?.computer?.id !== item.computerId)
    return wait('Saved for another computer. Edit it to send it here.');
  const images = item.images ?? [];
  const needs = [
    'turn-queue',
    ...(item.codeReply ? ['message-replies'] : []),
    ...(images.some(isPhoto) ? ['chat-attachments', 'file-upload', 'image-uploads'] : []),
    ...(images.some((image) => image.upload) ? ['file-upload'] : []),
    ...(images.some((image) => image.file && !image.upload) ? ['file-attachments'] : []),
    ...(images.some((image) => image.video) ? ['video-upload'] : []),
  ];
  for (const available of [
    client.availability('code', provider),
    ...needs.map((feature) => client.availability(feature)),
  ])
    if (!available.canSend) return wait(waitingFor(available));
  return { ready: true };
}

/** Upload a saved message's attachments and return them as they will be sent. */
export async function uploadSaved(item: OutboxItem) {
  if (!item.images?.length) return undefined;
  const client = getSharedRoomClient();
  const { account, patch, report } = useOutboxStore.getState();
  const images = withUploadIds(item.images);
  patch(item.id, { images });
  const assertActive = () => {
    const outbox = useOutboxStore.getState();
    if (
      !client ||
      client !== getSharedRoomClient() ||
      outbox.account !== account ||
      useComputerStore.getState().presence?.computer?.id !== item.computerId ||
      !outbox.items.some((saved) => saved.id === item.id)
    )
      throw new Error('The connection changed.');
  };
  try {
    for (const image of images) {
      assertActive();
      await transferAttachment(client!, image, item.computerId, assertActive, (text) =>
        report(item.id, text)
      );
    }
    assertActive();
  } finally {
    report(item.id, undefined);
  }
  return images;
}

type Host = {
  provider: (item: OutboxItem) => ComputerProvider | undefined;
  attempt: (item: OutboxItem) => Promise<Attempt>;
};

function createRunner(prefix: string) {
  // The hook rebinds this on every render, so retries use the screen's current state.
  let host: Host;
  return {
    bind: (next: Host) => void (host = next),
    runner: new OutboxRunner({
      items: () => useOutboxStore.getState().items.filter((item) => item.key.startsWith(prefix)),
      add: (item) => useOutboxStore.getState().add(item),
      patch: (id, patch) => useOutboxStore.getState().patch(id, patch),
      remove: (id) => useOutboxStore.getState().remove(id),
      ready: (item) => readiness(item, host.provider(item)),
      attempt: (item) => host.attempt(item),
    }),
  };
}

/** Drain one family of saved messages whenever the computer can take them. */
export function useOutbox(prefix: 'code:' | 'worker:', hydrated: boolean, host: Host) {
  const [{ runner, bind }] = React.useState(() => createRunner(prefix));
  React.useLayoutEffect(() => bind(host));
  const loaded = useOutboxStore((state) => state.hydrated);
  React.useEffect(() => {
    if (!hydrated || !loaded) return;
    const connected = () => {
      const { presence, status } = useComputerStore.getState();
      return status === 'open' && !!presence?.daemonConnected;
    };
    let was = connected();
    runner.start();
    const items = useOutboxStore.subscribe((next, previous) => {
      if (next.items !== previous.items) runner.kick();
    });
    const computer = useComputerStore.subscribe(() => {
      const is = connected();
      runner.kick(is && !was);
      was = is;
    });
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') runner.kick(true);
    });
    runner.kick(true);
    return () => {
      items();
      computer();
      app.remove();
      runner.stop();
    };
  }, [hydrated, loaded, runner]);
  return runner;
}
