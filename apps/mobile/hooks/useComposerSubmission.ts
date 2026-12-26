import * as React from 'react';
import { queuesFor } from '@/hooks/useOutbox';
import { withPreparedImages } from '@/lib/imagePreupload';
import type { ComposerImage } from '@/lib/imageAttachments';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useComputerStore, type useComputerAvailability } from '@/stores/computerStore';
import type { UploadOutcome } from './useVideoAttachment';

type Notice = { text: string; connection?: boolean };
type Submission = {
  draftKey: string;
  scope?: string;
  sessionId?: string;
  account: string | null;
  computerId?: string;
  feature: 'ask' | 'code';
  provider?: 'claude' | 'codex';
  disabled: boolean;
  supportsImages: boolean;
  images: ComposerImage[];
  text: () => string;
  availability: ReturnType<typeof useComputerAvailability>;
  upload: (images: ComposerImage[], active: () => boolean) => Promise<UploadOutcome>;
  cancelUpload: () => void;
  pickerBusy: boolean;
  submit: (text: string, images?: ComposerImage[], later?: string) => void | false | Promise<void | false>;
  steer?: (text: string, expectedTurnId?: string) => Promise<void>;
  steerTurnId?: string;
  clear: () => void;
  notice: (notice: Notice | null) => void;
};

const sameImages = (left: ComposerImage[], right: ComposerImage[]) =>
  left.length === right.length && left.every((image, index) => image === right[index]);

export function useComposerSubmission(options: Submission) {
  const latest = React.useRef<Submission | null>(null);
  const pending = React.useRef<{
    controller: AbortController;
    sameScope: () => boolean;
    current: () => boolean;
    dispatched: boolean;
  } | null>(null);
  const [phase, setPhase] = React.useState<'preparing' | 'sending'>();
  React.useLayoutEffect(() => () => {
    latest.current = null;
    pending.current?.controller.abort();
    pending.current = null;
  }, []);
  React.useLayoutEffect(() => {
    latest.current = options;
    const attempt = pending.current;
    if (attempt && (!attempt.sameScope() || (!attempt.dispatched && !attempt.current()))) {
      attempt.controller.abort();
      pending.current = null;
      setPhase(undefined);
    }
  });

  const cancel = () => {
    const attempt = pending.current;
    if (!attempt || attempt.dispatched) return;
    attempt.controller.abort();
    pending.current = null;
    latest.current?.cancelUpload();
    setPhase(undefined);
  };

  const send = async (intent: 'send' | 'steer' = 'send', held?: { turnId?: string }) => {
    const start = latest.current;
    if (!start || pending.current || start.disabled || start.pickerBusy) return;
    const rawText = start.text();
    const text = rawText.trim();
    const { draftKey, images, account, computerId, feature, provider } = start;
    if (!text && !images.length) return;
    start.notice(null);
    const steering = intent === 'steer';
    const targetTurn = held ? held.turnId : start.steerTurnId;
    if (steering && images.length) {
      start.notice({ text: 'Steering supports text. Use Send to queue attachments with your message.' });
      return;
    }
    if (steering && (!start.steer || !targetTurn || targetTurn !== start.steerTurnId)) {
      start.notice({ text: 'There is no active turn to influence. Your draft is kept.' });
      return;
    }
    if (!start.supportsImages && images.some(image => !image.file)) {
      start.notice({ text: 'Images are not supported here yet. Remove them, or keep this draft for a compatible chat.' });
      return;
    }
    const client = getSharedRoomClient();
    const saved = useComputerDraftStore.getState().drafts[draftKey];
    const controller = new AbortController();
    const sameScope = (dispatched: boolean) => {
      const live = latest.current;
      return !!live && live.feature === feature && live.draftKey === draftKey &&
        (live.scope === start.scope || (dispatched && start.scope === undefined)) &&
        live.account === account && live.computerId === computerId &&
        useComputerDraftStore.getState().account === account &&
        useComputerStore.getState().presence?.computer?.id === computerId;
    };
    const attempt = {
      controller, dispatched: false,
      sameScope: () => sameScope(attempt.dispatched),
      current: () => {
        const live = latest.current;
        const drafts = useComputerDraftStore.getState();
        const draft = drafts.drafts[draftKey];
        return pending.current === attempt && !controller.signal.aborted &&
          !!live && !live.disabled && attempt.sameScope() &&
          (attempt.dispatched || (getSharedRoomClient() === client && live.sessionId === start.sessionId &&
            live.provider === provider && live.supportsImages === start.supportsImages)) &&
          live.text() === rawText && sameImages(live.images, images) &&
          draft?.codeReply === saved?.codeReply && draft?.restoredAt === saved?.restoredAt &&
          draft?.outboxEditId === saved?.outboxEditId &&
          (draft?.text ?? '') === (saved?.text ?? '') && sameImages(draft?.images ?? [], saved?.images ?? []);
      },
    };
    pending.current = attempt;
    try {
      if (!attempt.current()) return;
      if (images.length) setPhase('preparing');
      let availability = client?.availability(feature, provider) ?? start.availability;
      if (client && (availability.state === 'other_device' || client.snapshot().yielded)) {
        await client.useHereForSend(controller.signal);
        if (!attempt.current()) return;
        availability = client.availability(feature, provider);
      }
      const offline = !steering && !availability.canSend && !!computerId && queuesFor(availability);
      if (!availability.canSend && !offline) {
        start.notice({ text: `${availability.title}. ${availability.detail}`, connection: true });
        return;
      }
      if (!offline && images.some(image => image.file && !image.upload) && !client?.availability('file-attachments').canSend) {
        start.notice({ text: 'Connect to an updated computer to send documents. Your draft is kept.' });
        return;
      }
      let later: string | undefined;
      if (images.length && !offline) {
        const result = await start.upload(images, attempt.current);
        if (!attempt.current() || result.state === 'stopped') return;
        if (result.state === 'blocked') {
          start.notice({ text: `${result.note} Your draft is kept.` });
          return;
        }
        if (result.state === 'later') later = result.note;
      }
      if (!attempt.current()) return;
      const live = latest.current!;
      if (steering && (!live.steer || live.steerTurnId !== targetTurn)) {
        live.notice({ text: 'There is no active turn to influence. Your draft is kept.' });
        return;
      }
      attempt.dispatched = true;
      if (images.length) setPhase('sending');
      if (steering) await live.steer!(text, targetTurn);
      else if (await live.submit(text, images.length ? withPreparedImages(images) : undefined, later) === false) {
        if (images.length && attempt.current()) start.notice({ text: 'Message was not sent. Your draft is kept.' });
        return;
      }
      if (attempt.current()) latest.current!.clear();
    } catch (error) {
      if (attempt.current()) {
        const message = error instanceof Error ? error.message : 'Your draft is kept. Try Send again.';
        start.notice({ text: steering && !message.includes('draft is kept') ? `${message} Your draft is kept.` : message });
      }
    } finally {
      if (pending.current === attempt) {
        pending.current = null;
        if (images.length) setPhase(undefined);
      }
    }
  };
  return { send, cancel, phase, isSubmitting: () => !!pending.current };
}
