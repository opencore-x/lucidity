import type { Message } from '../src/protocol';
import { HeldNotice } from './HeldNotice';
import { InlineNotice } from './InlineNotice';

/** What is happening to a message you sent, shown under its bubble. A plain send stays quiet at first. */
export function MessageDelivery({ delivery, blocked, onRetry, onRemove }: {
  blocked?: boolean; delivery: NonNullable<Message['delivery']>; onRetry: () => void; onRemove: () => void;
}) {
  const notice = <InlineNotice className="message-delivery" text={delivery.label} pending={!delivery.retryable}
    actions={delivery.retryable || delivery.removable ? <>
      {delivery.retryable && <button disabled={blocked} onClick={onRetry}>Try again</button>}
      <button onClick={onRemove}>Remove</button>
    </> : undefined} />;
  return delivery.transient ? <HeldNotice>{notice}</HeldNotice> : notice;
}
