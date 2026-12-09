import { useState, type ReactNode } from 'react';
import { Info, Loader2 } from 'lucide-react';
import { TOKEN_IDENTITY_LABEL, type ProviderAccount } from '@lucidity/shared';
import { Popover } from './Popover';

export type Provider = ProviderAccount['provider'];
export const providerNames = { claude: 'Claude', codex: 'Codex' } as const;
export const providerTitles = { claude: 'Claude Code', codex: 'Codex' } as const;

export function maskEmails(value: string) {
  return value.replace(/[\p{L}\p{N}.!#$%&'*+/=?^_\x60{|}~+-]+@([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*)/gu,
    (email, domain: string) => `${email[0]}•••@${domain}`);
}

export function AccountIdentity({ identity }: { identity: string }) {
  const masked = maskEmails(identity);
  const [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false);
  if (masked === identity) return <span>{identity}</span>;
  return <span className="provider-account-identity" tabIndex={0}
    onPointerEnter={event => setHovered(event.pointerType !== 'touch')}
    onPointerLeave={() => setHovered(false)}
    onFocus={event => setFocused(event.currentTarget.matches(':focus-visible'))}
    onBlur={() => setFocused(false)}>{hovered || focused ? identity : masked}</span>;
}

/** The computer's own login has no name of its own, so it reads as the first account of its kind. */
export function accountLabel(account: ProviderAccount) {
  return account.source === 'current' && account.label === 'Current computer account' ? `${providerNames[account.provider]} account 1` : maskEmails(account.label);
}

export function accountSource(account: ProviderAccount, computerName: string) {
  if (account.source === 'current') return `${providerNames[account.provider]} CLI on ${computerName}`;
  return account.source === 'existing' ? 'Linked from an existing profile' : 'Added in Lucidity';
}

export const formatDate = (time: number) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export type SignInState = { tone: 'ok' | 'warn' | 'needed' | 'waiting' | 'unknown'; title: string; detail?: string };
const DAY = 86_400_000, WARN_DAYS = 14;
export const hasToken = (account: ProviderAccount) => account.tokenExpiresAt !== undefined || account.tokenSavedAt !== undefined || account.tokenStorage === 'config';
export const isTokenIdentity = (account: ProviderAccount) => account.identity === TOKEN_IDENTITY_LABEL;
export function signInState(account: ProviderAccount, signingIn: boolean, now = Date.now()): SignInState {
  if (signingIn) return { tone: 'waiting', title: 'Signing in…' };
  if (account.status === 'sign-in-needed') {
    if (hasToken(account)) return { tone: 'needed', title: 'Token rejected', detail: 'Replace it or sign in again' };
    return { tone: 'needed', title: account.identity ? 'Sign-in needed' : 'Signed out' };
  }
  if (account.status === 'unknown') return { tone: 'unknown', title: 'Status unavailable' };
  if (account.provider !== 'claude') return { tone: 'ok', title: 'Signed in' };
  if (account.tokenExpiresAt !== undefined) {
    const days = Math.ceil((account.tokenExpiresAt - now) / DAY);
    if (days <= 0) return { tone: 'needed', title: 'Token expired', detail: `Ended ${formatDate(account.tokenExpiresAt)}` };
    if (days <= WARN_DAYS) return { tone: 'warn', title: 'Signed in', detail: `Token expires in ${days} ${days === 1 ? 'day' : 'days'}` };
    return { tone: 'ok', title: 'Signed in', detail: `One-year token, until ${formatDate(account.tokenExpiresAt)}` };
  }
  if (account.tokenStorage === 'config') return { tone: 'ok', title: 'Signed in', detail: 'Token from the config file' };
  if (account.tokenSavedAt) return { tone: 'ok', title: 'Signed in', detail: `Token saved ${formatDate(account.tokenSavedAt)}, expiry unknown` };
  return { tone: 'ok', title: 'Signed in', detail: 'Browser sign-in, renews every few weeks' };
}
export const statusAttr = (state: SignInState) => ({ ok: 'signed-in', warn: 'expiring', needed: 'sign-in-needed', waiting: 'waiting', unknown: 'unknown' })[state.tone];

/** Where the token is kept, in words for the person using it. */
export function tokenStorageNote(account: ProviderAccount, computerName: string) {
  if (account.tokenStorage === 'keychain') return `Stored in the keychain on ${computerName}.`;
  if (account.tokenStorage === 'file') return `Stored in a private file on ${computerName}.`;
  if (account.tokenStorage === 'config') return `Stored in ${computerName}’s config file, not the keychain. Paste it here once to move it to secure storage.`;
  return undefined;
}

export function timeAgo(time: number, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago` : `${Math.round(minutes / 60)} h ago`;
}

/** What the computer is doing right now, so a pause never looks like nothing happening. */
export function ActivityLine({ text }: { text: string }) {
  return <p className="provider-account-activity" role="status" aria-live="polite"><Loader2 size={14} className="spin" aria-hidden="true" />{text}</p>;
}

export const activityText = (command: { action: string; method?: string }) => ({
  saveToken: 'Checking the token with Claude. This can take up to a minute…',
  login: command.method === 'token' ? 'Starting claude setup-token…' : 'Starting sign-in…',
  check: 'Checking sign-in…', add: 'Adding the account…', remove: 'Disconnecting the account…', rename: 'Saving the name…',
  route: 'Saving…', clearToken: 'Removing the token…', cancel: 'Cancelling…',
} as Record<string, string>)[command.action];

export const relayTokenMessage = 'Your relay does not support one-year tokens yet. It needs an update first. Browser sign-in still works.';

/** A small "i" that explains a choice without taking space until it is asked for. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return <Popover className="info-tip" label={label} trigger={<Info size={14} aria-hidden="true" />}>{children}</Popover>;
}

export const oneYearTip = 'A normal Claude sign-in expires every few weeks. A token from claude setup-token lasts a year, can only be used to run Claude (it cannot change your account), and is kept in this computer’s keychain.';
export const browserTip = 'A normal Claude sign-in expires every few weeks, and you sign in again when it does. Pick this if you do not want a long-lived token.';
