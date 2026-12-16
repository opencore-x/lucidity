import { useState } from 'react';
import { Terminal } from 'lucide-react';
import type { ProviderAccountsView } from '@lucidity/shared';
import { providerNames } from './providerAccountParts';

export type SignInMethod = 'signin' | 'token' | 'cli' | 'device';
type Login = ProviderAccountsView['logins'][number];

export const signInCommand = { signin: 'claude auth login --claudeai', token: 'claude setup-token', cli: 'codex login', device: 'ChatGPT device sign-in' } as const;

export function loginMethod(login: Login, recent?: SignInMethod): SignInMethod {
  if (login.method === 'cli' || login.method === 'token') return login.method;
  if (login.method === 'signin') return login.provider === 'codex' ? 'device' : 'signin';
  if (login.provider === 'codex') return recent === 'cli' && !login.method ? 'cli' : 'device';
  return recent ?? (login.message.includes('token is saved') ? 'token' : 'signin');
}

function signInLink(login: Login) {
  if (!login.url) return undefined;
  try {
    const url = new URL(login.url);
    const domains = login.provider === 'codex' ? ['auth.openai.com'] : ['claude.ai', 'claude.com', 'anthropic.com'];
    if (url.protocol === 'https:' && !url.username && !url.password &&
      domains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))) return url.href;
  } catch { /* A malformed link is not actionable. */ }
}

export function ProviderSignIn({ login, method, profile, computerName, disabled, onInput, onCancel, onRetry, onAlternate }: {
  login: Login; method?: SignInMethod; profile: string; computerName: string; disabled: boolean;
  onInput: (data: string) => Promise<boolean>; onCancel: () => void; onRetry: () => void; onAlternate?: () => void;
}) {
  const [code, setCode] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const waiting = login.state === 'waiting';
  const claude = login.provider === 'claude';
  const selectedMethod = loginMethod(login, method);
  const command = signInCommand[selectedMethod];
  const url = waiting ? signInLink(login) : undefined;
  // Terminal text can include echoed authorization codes or credentials. Only
  // project recognized prompts to the display, never interpolate their output.
  const output = login.output?.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, ' ');
  const asksForCode = claude && !!output && /\b(?:paste|enter)\b[^\n]{0,65}\bcode\b/i.test(output);
  const progress = asksForCode ? (submitted ? 'Code sent. Waiting for confirmation…' : 'Claude is waiting for an authorization code.')
    : url ? (selectedMethod === 'device' ? 'ChatGPT returned a device code.' : 'Waiting for browser confirmation…')
    : 'Waiting for the sign-in prompt…';
  return <section className="provider-account-login" aria-label={`Sign-in for ${profile}`} data-state={login.state}>
    <header><Terminal size={15} aria-hidden="true" /><strong><code>{command}</code></strong></header>
    <p>{profile} · {computerName}</p>
    <div role="status">{waiting && selectedMethod === 'cli'
      ? `Finish in a browser on ${computerName}. Codex sends the browser back to the computer running the command.` : login.message}</div>
    {waiting ? <>
      {progress && <div className="provider-sign-in-output" role="log">{progress}</div>}
      <div className="provider-account-actions">
        {!claude && login.code && /^[A-Z0-9-]{1,40}$/i.test(login.code) && <span>Code <code>{login.code}</code></span>}
        {url && <a className="settings-link" href={url} target="_blank" rel="noreferrer">Open {claude ? 'Claude' : selectedMethod === 'cli' ? 'Codex' : 'ChatGPT'} sign-in</a>}
        <button className="quiet-button" type="button" disabled={disabled} onClick={onCancel}>Cancel sign-in</button>
      </div>
      {asksForCode && <form className="provider-inline-form" onSubmit={async event => {
        event.preventDefault();
        if (!code.trim() || disabled) return;
        if (await onInput(code.trim() + '\r')) { setCode(''); setSubmitted(true); }
      }}>
        <label>Authorization code<input type="password" value={code} onChange={event => setCode(event.target.value)}
          autoComplete="off" spellCheck={false} disabled={disabled} maxLength={3999} required /></label>
        <button className="quiet-button" disabled={disabled || !code.trim()}>Send code</button>
      </form>}
    </> : <div className="provider-account-actions">
      <button className="quiet-button" type="button" disabled={disabled} onClick={onRetry}>Try sign-in again</button>
      {onAlternate && <button className="quiet-button" type="button" disabled={disabled} onClick={onAlternate}>Choose another method</button>}
    </div>}
  </section>;
}
