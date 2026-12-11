import { useState } from 'react';
import { formatProviderErrorDetail, providerErrorHint } from '@lucidity/shared';
import type { Message } from '../src/protocol';

/** The next step for a failed provider turn, with its original text behind a collapsed Details. */
export function ProviderErrorDetails({ failure, provider }: { failure: NonNullable<Message['failure']>; provider?: Message['provider'] }) {
  const [copied, setCopied] = useState('');
  return <div className="provider-error">
    {failure.kind && <p className="provider-error-hint">{providerErrorHint(failure.kind, provider, { tokenSignIn: true })}</p>}
    {failure.detail && <details className="provider-error-detail">
      <summary>Details</summary>
      <pre>{formatProviderErrorDetail(failure.detail)}</pre>
      <button type="button" className="quiet-button" onClick={() => void navigator.clipboard.writeText(failure.detail!)
        .then(() => setCopied('Copied.'), () => setCopied('Couldn’t copy.'))}>Copy</button>
      {copied && <span className="provider-error-copied" role="status">{copied}</span>}
    </details>}
  </div>;
}

