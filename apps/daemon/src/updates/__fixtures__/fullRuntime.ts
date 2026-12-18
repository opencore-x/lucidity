import type { RoomClientOptions } from '../../room/client.js';
import { computerRuntime } from '../../room/computer.js';

// Exercise the actual announcement builder with every optional service present.
// Nothing here starts the services or reads an installed daemon's configuration.
export const fullRuntime = computerRuntime({
  config: { repos: [], repoRoots: [], capabilities: { tasks: true, memory: true } },
  updateReadiness: { managed: true, version: '0.16.0' },
  attachments: {}, videos: { available: true }, speech: { view: () => ({ available: true }) },
  modelLoadouts: true, models: {}, providerAccounts: {}, accountUsage: {}, usage: {},
  commands: {}, mcpStatus: {}, controls: {}, codeHandler: {}, progressChecks: {},
  workspaces: {}, workspaceIO: {}, recallService: {}, cloneHandler: {}, cloneRepository: {},
  attention: {}, getConfig: {}, automations: {}, setConfig: {},
} as unknown as RoomClientOptions);
