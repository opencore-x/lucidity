import type { HarnessRequestInput } from '../../packages/shared/src/index.js';

export const account = {
  id: '10000000-0000-4000-8000-000000000001', name: 'Synthetic', email: 'fixture@example.invalid',
};
export const computerId = 'fixture-daemon';
export const repoId = 'fixture/checkout';
export const firstAddress = 'http://127.0.0.1:31031';
export const secondAddress = 'http://127.0.0.1:31032';
export const devices = {
  host: '20000000-0000-4000-8000-000000000001',
  macbook: '20000000-0000-4000-8000-000000000002',
};
export const leaseMs = 5 * 60_000;
export type Identity = {
  accountId: string; deviceId: string; computerId: string; grant: string; protocol: number;
};
export type Request =
  | { kind: 'bootstrap' }
  | { kind: 'dial'; address: string; identity: Identity }
  | { kind: 'read'; address: string; identity: Identity; input: HarnessRequestInput }
  | { kind: 'change'; change: 'address' | 'revoke' | 'expire' | 'settings-only' | 'incompatible' | 'hold' | 'hold-history' | 'release' | 'reset' }
  | { kind: 'state' }
  | { kind: 'host-read-start'; grantRoot: string }
  | { kind: 'host-read-offer'; headers: Record<string, string>; body: string }
  | { kind: 'host-read-poll' }
  | { kind: 'host-read-revoke' }
  | { kind: 'clock'; at: number }
  | { kind: 'shutdown' };
