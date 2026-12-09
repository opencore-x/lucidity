import { useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import type { ProviderAccount } from '@lucidity/shared';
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

export type SignInState = { tone: 'ok' | 'needed' | 'waiting' | 'unknown'; title: string; detail?: string };
export function signInState(account: ProviderAccount, signingIn: boolean): SignInState {
  if (signingIn) return { tone: 'waiting', title: 'Signing in…' };
  if (account.status === 'sign-in-needed') return { tone: 'needed', title: account.identity ? 'Sign-in needed' : 'Signed out' };
  if (account.status === 'unknown') return { tone: 'unknown', title: 'Status unavailable' };
  if (account.provider !== 'claude') return { tone: 'ok', title: 'Signed in' };
  if (account.tokenExpiresAt !== undefined) return { tone: 'ok', title: 'Signed in', detail: `One-year token, until ${formatDate(account.tokenExpiresAt)}` };
  if (account.tokenSavedAt) return { tone: 'ok', title: 'Signed in', detail: `Token saved ${formatDate(account.tokenSavedAt)}` };
  return { tone: 'ok', title: 'Signed in', detail: 'Browser sign-in, renews every few weeks' };
}

/** A small "i" that explains a choice without taking space until it is asked for. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return <Popover className="info-tip" label={label} trigger={<Info size={14} aria-hidden="true" />}>{children}</Popover>;
}

export const oneYearTip = 'A normal Claude sign-in expires every few weeks. A token from claude setup-token lasts a year, can only be used to run Claude (it cannot change your account), and is kept in this computer’s keychain.';
export const browserTip = 'A normal Claude sign-in expires every few weeks, and you sign in again when it does. Pick this if you do not want a long-lived token.';
