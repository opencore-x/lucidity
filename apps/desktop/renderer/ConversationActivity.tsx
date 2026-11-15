import { useEffect, useState } from 'react';

function WaitingForComputer() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 2_000);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <div className="activity" role="status">Waiting for computer…</div> : null;
}

export function ConversationActivity({ text }: { text: string }) {
  // Normal receipt/queue transitions resolve quickly. Show a persistent wait,
  // while keeping real provider progress immediate.
  return text === 'Waiting for computer…'
    ? <WaitingForComputer />
    : <div className="activity" role="status">{text}</div>;
}
