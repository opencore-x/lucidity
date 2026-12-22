import { ProviderAccountCommandSchema, ProviderAccountsViewSchema, type ProviderAccountCommand, type ProviderAccountsView } from '@lucidity/shared';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { uuidv7 } from 'uuidv7';
import {
  ConfigResponseSchema, AgentModelOptionSchema, DaemonConfigPatchSchema, DaemonConfigViewSchema,
  type DaemonConfigView, type DaemonConfigPatch, type AgentModelOption,
  type HarnessRequestInput,
} from '@lucidity/shared';
import type { WorkbenchConnection } from './workbench.js';
import { CONTROL_UNAVAILABLE_MESSAGE } from './errorText.js';
import { settleLostReply } from './lostReply.js';
import type { HostReadClient } from './hostReadClient.js';

export interface ComputerSettingsState {
  computerId: string;
  config: DaemonConfigView;
  needsRestart?: boolean;
  restarting?: boolean;
}
export interface ComputerSettingsRequests {
  providerAccounts: { input: { computerId: string; command: ProviderAccountCommand }; output: ProviderAccountsView };
  computerSettings: { input: void; output: ComputerSettingsState };
  saveComputerSettings: {
    input: { computerId: string; patch: DaemonConfigPatch; expected: DaemonConfigView; restart: boolean };
    output: ComputerSettingsState;
  };
  computerModels: { input: { computerId: string; provider: 'claude' | 'codex' }; output: AgentModelOption[] };
}
const patchSchema = DaemonConfigPatchSchema.strict();
const inputs = {
  providerAccounts: z.object({ computerId: z.string().min(1), command: ProviderAccountCommandSchema }).strict(),
  computerSettings: z.void(),
  saveComputerSettings: z.object({ computerId: z.string().min(1), patch: patchSchema, expected: DaemonConfigViewSchema, restart: z.boolean() }).strict(),
  computerModels: z.object({ computerId: z.string().min(1), provider: z.enum(['claude', 'codex']) }).strict(),
};
export const computerSettingsMethods = new Set(Object.keys(inputs));

/** Uses the phone's redacted config protocol; no local config file or credentials cross IPC. */
export class ComputerSettingsService {
  constructor(
    private readonly connection: WorkbenchConnection,
    private readonly localReads?: Pick<HostReadClient, 'read'>,
  ) {}

  private signedIn() {
    const { view } = this.connection;
    if (view.auth !== 'signed-in' || view.signInRequired || !view.account) throw Error('Sign in to read computer settings.');
    return { view, accountId: view.account.id };
  }

  private localReadScope() {
    const { view, accountId } = this.signedIn();
    // A verified local grant can stand on its own while the relay is checking.
    if (view.compatibility === 'blocked' || view.compatibility === 'updating' ||
        (view.workReady === false && view.compatibility !== 'checking'))
      throw Error(view.message || 'Update Lucidity on your computer before reading settings.');
    return { accountId, deviceId: view.device?.id, computerId: view.presence?.computer?.id };
  }

  private session(computerId?: string, write = false) {
    const { view, accountId } = this.signedIn();
    const client = this.connection.client;
    const computer = view.presence?.computer;
    if (!view.connected || !view.presence?.daemonConnected || !computer || !client)
      throw Error('Your paired computer is offline. Reconnect to read its settings.');
    if (view.workReady === false) throw Error(view.message || 'Update Lucidity on your computer before changing settings.');
    if (computerId && computer.id !== computerId) throw Error('The paired computer changed. Reopen Settings.');
    if (write && view.presence.readOnly !== false) throw Error(CONTROL_UNAVAILABLE_MESSAGE);
    return { accountId, computerId: computer.id, client };
  }

  async call(method: string, value?: unknown): Promise<unknown> {
    if (!Object.hasOwn(inputs, method)) throw Error('Unsupported computer settings operation.');
    const key = method as keyof ComputerSettingsRequests;
    const input = inputs[key].parse(value);
    if (key === 'computerSettings' && this.localReads) {
      const scope = this.localReadScope();
      const local = await this.localReads.read({ id: uuidv7(), kind: 'getConfig' }, AbortSignal.timeout(3000));
      const current = this.localReadScope();
      if (current.accountId !== scope.accountId || current.computerId !== scope.computerId || current.deviceId !== scope.deviceId)
        throw Error('The connection changed. Reopen Settings.');
      if (local.status === 'denied') throw Error('Local computer access could not be verified. Reconnect to check access.');
      if (local.status === 'ready') {
        if (scope.computerId && local.computerId !== scope.computerId)
          throw Error('The paired computer changed. Reopen Settings.');
        const result = ConfigResponseSchema.parse(local.response);
        return { computerId: local.computerId, config: result.config } satisfies ComputerSettingsState;
      }
    }
    const write = key === 'saveComputerSettings' || (key === 'providerAccounts' && (input as ComputerSettingsRequests['providerAccounts']['input']).command.action !== 'list');
    const session = this.session(input?.computerId, write);
    const request = async (body: HarnessRequestInput) => {
      const current = this.session(session.computerId, write);
      if (current.accountId !== session.accountId || current.client !== session.client)
        throw Error('The connection changed. Reopen Settings.');
      const result = await session.client.request(body);
      const after = this.session(session.computerId);
      if (after.accountId !== session.accountId || after.client !== session.client)
        throw Error('The connection changed. Reload settings to check the saved values.');
      if ('error' in result && result.error) throw Error(String(result.error));
      return result;
    };
    if (key === 'providerAccounts') {
      const args = input as ComputerSettingsRequests['providerAccounts']['input'];
      const result = await request({ id: uuidv7(), kind: 'provider-accounts', command: args.command });
      if (result.kind !== 'provider-accounts') throw Error('Update Lucidity on your computer to manage AI accounts.');
      return ProviderAccountsViewSchema.parse(result.accounts);
    }
    if (key === 'computerModels') {
      const args = input as ComputerSettingsRequests['computerModels']['input'];
      const result = await request({ id: uuidv7(), kind: 'models', provider: args.provider });
      if (result.kind !== 'models') throw Error('The computer could not load its models.');
      return z.array(AgentModelOptionSchema).parse(result.models);
    }
    let result = ConfigResponseSchema.parse(await request({ id: uuidv7(), kind: 'getConfig' }));
    if (write) {
      const args = input as ComputerSettingsRequests['saveComputerSettings']['input'];
      if (!Object.keys(args.patch).length) throw Error('No settings changed.');
      if (args.patch.modelLoadouts && (!result.config.modelLoadouts ||
        (this.connection.view.presence?.relay && !this.connection.view.presence.relay.configFields?.includes('modelLoadouts')))) {
        throw Error('Update Lucidity on your computer and relay to edit model loadouts.');
      }
      // Only compare edited fields; unrelated phone edits can safely coexist with this draft.
      for (const field of Object.keys(args.patch) as (keyof DaemonConfigPatch)[]) {
        if (field === 'capabilities') {
          for (const capability of Object.keys(args.patch.capabilities ?? {}) as (keyof NonNullable<DaemonConfigPatch['capabilities']>)[]) {
            if ((args.expected.capabilities[capability] ?? false) !== (result.config.capabilities[capability] ?? false))
              throw Error('Computer settings changed on another device. Reload settings before saving.');
          }
        } else if (!isDeepStrictEqual(args.expected[field], result.config[field])) {
          throw Error('Computer settings changed on another device. Reload settings before saving.');
        }
      }
      try { result = ConfigResponseSchema.parse(await request({ id: uuidv7(), kind: 'setConfig', patch: args.patch, restart: args.restart })); }
      catch (error) {
        // A restart or slow write can lose the reply; the saved values are the answer.
        await settleLostReply(error, async () => {
          const saved = ConfigResponseSchema.parse(await request({ id: uuidv7(), kind: 'getConfig' }));
          const matches = (Object.keys(args.patch) as (keyof DaemonConfigPatch)[]).every(field => field === 'capabilities'
            ? Object.entries(args.patch.capabilities ?? {}).every(([capability, value]) =>
              (saved.config.capabilities[capability as keyof typeof saved.config.capabilities] ?? false) === value)
            : isDeepStrictEqual(saved.config[field], args.patch[field]));
          if (matches) result = saved;
          return matches;
        }, 'The computer settings weren’t saved. Try again.');
      }
      // An older relay can drop unknown settings fields and still return a successful response.
      if (args.patch.modelLoadouts && !isDeepStrictEqual(result.config.modelLoadouts, args.patch.modelLoadouts))
        throw Error('The model loadout was not saved. Update Lucidity on your computer and relay.');
      if (args.patch.batchInstructions !== undefined && result.config.batchInstructions !== args.patch.batchInstructions)
        throw Error('The batch instructions were not saved. The relay or your computer needs a Lucidity update first.');
    }
    return { computerId: session.computerId, config: result.config, needsRestart: result.needsRestart, restarting: result.restarting } satisfies ComputerSettingsState;
  }
}
