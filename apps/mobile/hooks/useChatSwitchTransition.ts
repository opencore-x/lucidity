import { useCallback, useEffect, useState } from 'react';

/** Mount the expensive transcript only after the loading veil has had a frame to paint. */
export function useChatSwitchTransition() {
  const [mountTranscript, setMountTranscript] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setMountTranscript(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const onReady = useCallback(() => setReady(true), []);
  return { mountTranscript, ready, onReady };
}
