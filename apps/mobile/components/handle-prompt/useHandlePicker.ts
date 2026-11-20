import * as React from 'react';
import { AppState } from 'react-native';
import { normalizeHandle, HandleSchema } from '@lucidity/shared';
import { handlesApi } from '@/api/social';
import { useClaimHandle, useHandleAvailability, useMe } from '@/hooks/useMe';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useHandlePromptStore } from '@/stores/handlePromptStore';
import {
  handleCandidates,
  shouldOfferHandle,
  HANDLE_DONE_MS,
} from '@/lib/handlePrompt';

const DEBOUNCE_MS = 400;
/** Let the first screen settle before a sheet rises over it. */
const OFFER_DELAY_MS = 1200;

export type HandlePhase = 'pick' | 'saving' | 'done';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Opens the sheet on its own when the rules in `shouldOfferHandle` allow it. */
export function useHandleOffer() {
  const me = useMe();
  const { refetch } = me;
  const loaded = me.isSuccess;
  const hasHandle = Boolean(me.data?.handle);
  const navReady = useNavPrefsStore((s) => s.hasHydrated);
  const hasOnboarded = useNavPrefsStore((s) => s.hasOnboarded);
  const { hasHydrated, accountId, activate, shownThisSession, dismissCount, lastDismissedAt, open } =
    useHandlePromptStore();

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refetch(); });
    return () => subscription.remove();
  }, [refetch]);
  React.useEffect(() => {
    if (hasHydrated && me.data?.id) activate(me.data.id);
  }, [hasHydrated, me.data?.id, activate]);
  React.useEffect(() => {
    if (!loaded || !navReady || !hasHydrated || accountId !== me.data?.id) return;
    const offer = shouldOfferHandle({
      hasHandle, hasOnboarded, shownThisSession, dismissCount, lastDismissedAt, now: Date.now(),
    });
    if (!offer) return;
    const timer = setTimeout(open, OFFER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [accountId, me.data?.id, loaded, navReady, hasHydrated, hasHandle, hasOnboarded, shownThisSession, dismissCount, lastDismissedAt, open]);
}

/**
 * Everything the sheet does that is not drawing: the suggestion, the availability
 * verdict, and the save with its held orb. Both platforms' sheets render from this.
 */
export function useHandlePicker() {
  const isPresented = useHandlePromptStore((s) => s.isPresented);
  const close = useHandlePromptStore((s) => s.close);
  const me = useMe().data;
  const claim = useClaimHandle();

  const [raw, setRaw] = React.useState('');
  const [suggestion, setSuggestion] = React.useState<string | null>(null);
  const [debounced, setDebounced] = React.useState<string | null>(null);
  const [phase, setPhase] = React.useState<HandlePhase>('pick');
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const typed = React.useRef(false);
  const alive = React.useRef(true), saving = React.useRef(false);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [dirty, setDirty] = React.useState(false);

  const name = me?.name ?? null;
  const email = me?.email ?? null;

  // Find a suggestion that is actually free before offering it, so the sheet never
  // opens on a name it then has to mark as taken.
  React.useEffect(() => {
    if (!isPresented) return;
    let cancelled = false;
    typed.current = false;
    void (async () => {
      for (const candidate of handleCandidates({ name, email }).slice(0, 4)) {
        const verdict = await handlesApi.available(candidate).catch(() => null);
        if (cancelled || typed.current) return;
        if (verdict?.available) {
          setSuggestion(candidate);
          setRaw(candidate);
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isPresented, name, email]);

  const onChangeText = React.useCallback((text: string) => {
    typed.current = true;
    setDirty(true);
    setError(null);
    setRaw(text);
  }, []);

  const canonical = normalizeHandle(raw);
  const validation = HandleSchema.safeParse(raw);
  const longEnough = validation.success;

  React.useEffect(() => {
    if (!longEnough) return;
    const timer = setTimeout(() => setDebounced(canonical), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [canonical, longEnough]);

  const availability = useHandleAvailability(isPresented ? debounced : null);
  // Only for the text on screen now, or the last handle's verdict shows against this one.
  const verdict = availability.data?.handle === canonical ? availability.data : undefined;
  const available = longEnough && verdict?.available === true && !availability.isError;
  React.useEffect(() => {
    if (me?.handle && phase === 'pick' && isPresented) close(false);
  }, [me?.handle, phase, isPresented, close]);
  const checking = longEnough && !verdict && !availability.isError && (debounced !== canonical || availability.isFetching);

  const hint: { text: string; tone: 'muted' | 'bad' | 'good' } | null = error
    ? { text: error, tone: 'bad' }
    : !validation.success && canonical.length > 0
      ? { text: validation.error.issues[0].message, tone: 'bad' }
      : availability.isError && debounced === canonical
        ? { text: 'Could not check availability. Try again.', tone: 'bad' }
      : verdict && !verdict.available
        ? { text: verdict.reason ?? `@${canonical} is taken.`, tone: 'bad' }
        : available
          ? { text: `@${canonical} is available.`, tone: 'good' }
          : null;

  const save = React.useCallback(async () => {
    if (!available || phase !== 'pick' || saving.current) return;
    saving.current = true;
    setPhase('saving');
    setSaved(canonical);
    try {
      await claim.mutateAsync(canonical);
    } catch (err) {
      saving.current = false;
      if (!alive.current) return;
      setPhase('pick');
      setError(err instanceof Error && err.message ? err.message : 'Could not save that handle. Try again.');
      return;
    }
    saving.current = false;
    if (!alive.current) return;
    setPhase('done');
    await wait(HANDLE_DONE_MS);
    if (alive.current) close(false);
  }, [available, phase, canonical, claim, close]);

  const dismiss = React.useCallback(() => {
    // The sheet reports closing after a save too; only an unsaved close is a "not now".
    if (phase === 'saving') return;
    close(phase === 'pick');
  }, [phase, close]);

  /** Wired to the sheet's own after-dismiss callback, ready for the next time it opens. */
  const reset = React.useCallback(() => {
    setRaw('');
    setSuggestion(null);
    setDebounced(null);
    setPhase('pick');
    setError(null);
    setSaved(null);
    setDirty(false);
  }, []);

  return {
    name, retryAvailability: () => void availability.refetch(), availabilityError: availability.isError, isPresented, phase, raw, suggestion, canonical, saved, hint, checking, dirty,
    canSave: available && phase === 'pick',
    onChangeText, save, dismiss, reset,
  };
}
