import * as React from 'react';
import { AppState } from 'react-native';
import type { Availability, CodeRequest, ComputerProvider } from '@lucidity/shared';
import { OutboxRejected, OutboxRunner, trackDelivery, type Attempt, type DispatchContext, type OutboxItem } from '@/lib/outbox';
import { isPhoto, transferAttachment, withUploadIds } from '@/lib/outboxTransfer';
import { getSharedRoomClient, type AskCallbacks, type LucidRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';
import { useOutboxStore } from '@/stores/outboxStore';
import { canTryCodeLan, recoverOrSendCode, verifiedCodeWritesFor } from '@/lib/savedCodeDelivery';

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
  const code = client.availability('code', provider);
  if (queuesFor(code) && canTryCodeLan(client, item)) return { ready: true };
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
    code,
    ...needs.map((feature) => client.availability(feature)),
  ])
    if (!available.canSend) return wait(waitingFor(available));
  return { ready: true };
}

/** Upload a saved message's attachments and return them as they will be sent. */
export async function uploadSaved(item: OutboxItem) {
  if (!item.images?.length) return undefined;
  const client = getSharedRoomClient();
  const { generation, patch, report } = useOutboxStore.getState();
  const images = withUploadIds(item.images);
  const assertActive = () => {
    const outbox = useOutboxStore.getState();
    if (
      !client ||
      client !== getSharedRoomClient() ||
      outbox.generation !== generation ||
      useComputerStore.getState().presence?.computer?.id !== item.computerId ||
      !outbox.items.some((saved) => saved.id === item.id)
    )
      throw new Error('The connection changed.');
  };
  try {
    assertActive();
    await patch(item.id, { images });
    for (const image of images) {
      assertActive();
      await transferAttachment(client!, image, item.computerId, assertActive, (text) =>
        report(item.id, text)
      );
    }
    assertActive();
  } finally {
    if (useOutboxStore.getState().generation === generation) report(item.id, undefined);
  }
  return images;
}

export function savedCodeScope(item: OutboxItem, client: LucidRoomClient) {
  const generation = useOutboxStore.getState().generation;
  const computer = client.codeDeliveryScope().computer;
  return (requireSaved = true) => {
    const outbox = useOutboxStore.getState();
    return outbox.generation === generation && (!requireSaved || outbox.items.some(saved => saved.id === item.id)) &&
      client.codeDeliveryScope().computer === computer && client === getSharedRoomClient() && useComputerStore.getState().presence?.computer?.id === item.computerId;
  };
}

/** The same captured account, computer and conversation must own the write,
 * the receipt and the eventual socket send. */
export function dispatchSavedCode(input: {
  item: OutboxItem; client: LucidRoomClient; request: CodeRequest; context: DispatchContext;
  revision: string; currentRevision(): string | undefined;
  callbacks: AskCallbacks; settle(attempt: Attempt): void; discard(): void;
}) {
  const { client, item, request, revision, currentRevision, callbacks, context, settle, discard } = input;
  const scoped = savedCodeScope(item, client);
  const connection = client.codeDeliveryScope().connection;
  const current = () => scoped(false) && currentRevision() === revision;
  const update = (attempt: Attempt) => queueMicrotask(() => {
    if (current() && attempt.state !== 'accepted') {
      client.forget(item.id);
      discard();
    }
    settle(current() ? attempt : { state: 'waiting' });
  });
  const guarded = Object.fromEntries(Object.entries(callbacks).map(([key, value]) => [
    key, typeof value === 'function' ? (...args: unknown[]) => { if (current()) value(...args); } : value,
  ])) as unknown as AskCallbacks;
  const tracked = trackDelivery(guarded, update);
  void recoverOrSendCode(item, request, revision, {
    assertCurrent: (requireRelay = true) => {
      const live = client.codeDeliveryScope();
      if (!current() || !scoped() || (requireRelay && (!live.ready || live.connection !== connection)))
        throw new Error('The account, computer or conversation changed. Your message is saved.');
      if (item.revision !== undefined && item.revision !== revision)
        throw new OutboxRejected('This conversation changed. Your message is saved for review.');
    },
    verified: {
      provider: () => verifiedCodeWritesFor(client),
      relayReady: () => client.pairedCodeWriteState().relayReady && client.availability('code').canSend,
      target: () => {
        const { account } = useOutboxStore.getState();
        const scope = verifiedCodeWritesFor(client)?.scope();
        if (AppState.currentState === 'active' && scope?.accountId === account && scope.computerId === item.computerId)
          return scope;
      },
    },
    save: (wire, frozen) => useOutboxStore.getState().patch(item.id, { sent: { ...context, wire, frozen } }),
    receipt: async wire => {
      if (!client.getComputerPresence()?.runtime?.features.includes('durable-delivery'))
        throw new OutboxRejected('Update your computer to confirm this saved message before retrying.');
      const receiptEpoch = client.codeDeliveryScope().connection;
      const result = (await client.workspaces({ action: 'delivery-status', repoId: wire.repoId, workerId: wire.workerId,
        checkout: wire.mode === 'in-place', requestId: wire.id }))?.delivery;
      return client.codeDeliveryScope().connection === receiptEpoch ? result : undefined;
    },
    send: wire => {
      client.forget(item.id);
      client.sendCodeRequest(wire, tracked);
    },
    recover: wire => {
      client.forget(item.id);
      tracked.onAccepted?.();
      client.pull(item.id, 0, tracked, {
        computerId: item.computerId, repoId: wire.repoId, workerId: wire.workerId,
        mode: wire.mode === 'in-place' ? 'in-place' : 'worktree', current,
      });
    },
  }).catch(error => update({
    state: error instanceof OutboxRejected ? 'failed' : 'waiting',
    note: error instanceof Error ? error.message : 'Could not send.',
  }));
  return item.id;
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
      scope: () => useOutboxStore.getState().generation,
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
