import * as React from 'react';

/** Opening the pill starts listening; later presses send or start another utterance. */
export function useActVoiceTrigger({
  active,
  presses,
  sessionOpen,
  openSession,
  toggle,
  resumeAfterSilence = false,
}: {
  active: boolean;
  presses: number;
  sessionOpen: boolean;
  openSession: () => void;
  toggle: () => void;
  /** An open, idle session ended without words; keep the opening interaction hands-free. */
  resumeAfterSilence?: boolean;
}) {
  // The opening tap can precede this component's mount. Remember visibility as well as taps
  // so that first activation (and every reopening) starts the mic without another press.
  const previous = React.useRef({ active: false, presses });
  React.useEffect(() => {
    const last = previous.current;
    previous.current = { active, presses };
    if (!active) return;
    if (!last.active) openSession();
    else if (presses !== last.presses) {
      if (sessionOpen) toggle();
      else openSession();
    } else if (resumeAfterSilence) {
      // Let the previous native recognizer finish unwinding before opening another capture.
      const timer = setTimeout(openSession, 250);
      return () => clearTimeout(timer);
    }
  }, [active, presses, sessionOpen, openSession, toggle, resumeAfterSilence]);
}
