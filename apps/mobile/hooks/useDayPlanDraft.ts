import * as React from 'react';
import { dayPlanStorage } from '@/lib/day-plan-storage';
import type { PlanDraft } from '@/lib/day-plan-draft';

/** Mount under an account/date key so loading another scope cannot overwrite this draft. */
export function useDayPlanDraft(scope: string) {
  const storage = React.useMemo(() => dayPlanStorage(scope), [scope]);
  const [draft, setDraft] = React.useState<PlanDraft | null>(null);
  const current = React.useRef(draft);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let active = true;
    void storage.load().then((saved) => {
      if (active) { current.current = saved; setDraft(saved); setLoaded(true); }
    }).catch(() => { if (active) setError('Couldn’t open the draft saved on this phone. Retry to keep your work safe.'); });
    return () => { active = false; };
  }, [storage]);
  const update = React.useCallback((next: PlanDraft | null | ((old: PlanDraft | null) => PlanDraft | null)) => {
    const value = typeof next === 'function' ? next(current.current) : next;
    current.current = value; setDraft(value);
    void storage.write(value).then(() => setError(null))
      .catch(() => setError('Your draft could not be saved on this phone. Keep this screen open and try again.'));
  }, [storage]);
  const flush = React.useCallback(async (value: PlanDraft | null) => {
    current.current = value; setDraft(value);
    await storage.write(value); setError(null);
  }, [storage]);
  return { draft, loaded, error, update, flush, current };
}
