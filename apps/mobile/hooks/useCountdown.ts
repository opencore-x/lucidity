import * as React from 'react';

/**
 * A seconds counter that runs down to zero once, and again on demand.
 *
 * Every step in the signed-out flow that mails a code has a resend link under it, and a resend
 * link with no cooling-off period is a way to get rate-limited by Clerk while looking like the
 * button is broken. This is the shared copy: it was written twice for the verify-email step
 * (once per platform) before the second-factor step needed a third and fourth.
 *
 * Lives under `hooks/` rather than beside the forms because a twin cannot import its own base
 * name, so anything both `x.tsx` and `x.android.tsx` need has to sit in a third module.
 */
export function useCountdown(seconds = 30) {
  const [countdown, setCountdown] = React.useState(seconds);
  const intervalRef = React.useRef<ReturnType<typeof setInterval> | null>(null);

  // Starts ticking; the interval's setState is async (not flagged), so the mount
  // effect can call this without a synchronous setState-in-effect.
  const tick = React.useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  const restartCountdown = React.useCallback(() => {
    setCountdown(seconds);
    tick();
  }, [seconds, tick]);

  React.useEffect(() => {
    tick();
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [tick]);

  return { countdown, restartCountdown };
}
