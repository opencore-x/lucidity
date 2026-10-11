import * as React from 'react';
import { normalizeHandle, HANDLE_MIN_LENGTH } from '@lucidity/shared';
import { handlesApi } from '@/api/social';
import { useClaimHandle, useHandleAvailability, useMe } from '@/hooks/useMe';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useHandlePromptStore } from '@/stores/handlePromptStore';
import {
  handleCandidates,
  shouldOfferHandle,
  HANDLE_DONE_MS,
  HANDLE_SAVE_MIN_MS,
} from '@/lib/handlePrompt';

const DEBOUNCE_MS = 400;
/** Let the first screen settle before a sheet rises over it. */
const OFFER_DELAY_MS = 1200;

export type HandlePhase = 'pick' | 'saving' | 'done';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Opens the sheet on its own when the rules in `shouldOfferHandle` allow it. */
export function useHandleOffer() {
  const me = useMe();
  const loaded = me.isSuccess;
  const hasHandle = Boolean(me.data?.handle);
  const navReady = useNavPrefsStore((s) => s.hasHydrated);
  const hasOnboarded = useNavPrefsStore((s) => s.hasOnboarded);
  const { hasHydrated, shownThisSession, dismissCount, lastDismissedAt, open } =
    useHandlePromptStore();

  React.useEffect(() => {
    if (!loaded || !navReady || !hasHydrated) return;
    const offer = shouldOfferHandle({
      hasHandle, hasOnboarded, shownThisSession, dismissCount, lastDismissedAt, now: Date.now(),
    });
    if (!offer) return;
    const timer = setTimeout(open, OFFER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loaded, navReady, hasHydrated, hasHandle, hasOnboarded, shownThisSession, dismissCount, lastDismissedAt, open]);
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
  const longEnough = canonical.length >= HANDLE_MIN_LENGTH;

  React.useEffect(() => {
    if (!longEnough) return;
    const timer = setTimeout(() => setDebounced(canonical), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [canonical, longEnough]);

  const availability = useHandleAvailability(isPresented ? debounced : null);
  // Only for the text on screen now, or the last handle's verdict shows against this one.
  const verdict = availability.data?.handle === canonical ? availability.data : undefined;
  const available = longEnough && verdict?.available === true;
  const checking = longEnough && !verdict && (debounced !== canonical || availability.isFetching);

  const hint: { text: string; tone: 'muted' | 'bad' | 'good' } | null = error
    ? { text: error, tone: 'bad' }
    : canonical.length > 0 && !longEnough
      ? { text: `At least ${HANDLE_MIN_LENGTH} characters.`, tone: 'muted' }
      : verdict && !verdict.available
        ? { text: verdict.reason ?? `@${canonical} is taken.`, tone: 'bad' }
        : available
          ? { text: `@${canonical} is available.`, tone: 'good' }
          : null;

  const save = React.useCallback(async () => {
    if (!available || phase !== 'pick') return;
    setPhase('saving');
    setSaved(canonical);
    try {
      await Promise.all([claim.mutateAsync(canonical), wait(HANDLE_SAVE_MIN_MS)]);
    } catch (err) {
      setPhase('pick');
      setError(err instanceof Error && err.message ? err.message : 'Could not save that handle. Try again.');
      return;
    }
    setPhase('done');
    await wait(HANDLE_DONE_MS);
    close(false);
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
    isPresented, phase, raw, suggestion, canonical, saved, hint, checking, dirty,
    canSave: available && phase === 'pick',
    onChangeText, save, dismiss, reset,
  };
}
