import { HeldNotice } from './HeldNotice';

export function ConversationActivity({ text }: { text: string }) {
  // Normal receipt/queue transitions resolve quickly. Show a persistent wait,
  // while keeping real provider progress immediate.
  const activity = <div className="activity" role="status">{text}</div>;
  return text === 'Waiting for computer…' ? <HeldNotice>{activity}</HeldNotice> : activity;
}
