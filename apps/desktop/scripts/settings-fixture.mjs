import { DEFAULT_MODEL_LOADOUTS } from '@lucidity/shared';
import { ComputerSettingsService, computerSettingsMethods } from '../src/computerSettings.ts';

export function settingsFixture(connection, publish) {
  let config = {
    chatProvider: 'claude', codeProvider: 'claude', chatModel: 'default', codeModel: 'Fixture model',
    chatEffort: 'auto', codeEffort: 'high', reflect: true, allowInPlace: true,
    modelLoadouts: structuredClone(DEFAULT_MODEL_LOADOUTS),
    briefingTime: '08:00', weeklyReview: true, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
    delivery: 'stdout', machineName: 'Studio computer', timezone: null,
    capabilities: { tasks: true, memory: true, connected: true, automations: true }, agentMode: 'off',
    apiUrl: 'https://fixture.invalid', chatPort: 3333, shellCwd: '/fixture/projects', vaultPath: '/fixture/memory',
    notesPath: '/fixture/notes', workspaceRoot: null, repos: [], repoRoots: [], hasOauthToken: true,
    sttModel: 'speech-one', speech: { available: true, models: [
      { id: 'speech-one', label: 'Speech One', description: 'First fixture model' },
      { id: 'speech-two', label: 'Speech Two', description: 'Second fixture model' },
    ] },
  };
  const service = new ComputerSettingsService(connection);
  const writes = [];
  let failRead = false, failWrite = false, holdRead = false, releaseRead;
  const update = patch => { connection.view = { ...connection.view, presence: { ...connection.view.presence, ...patch } }; publish({ type: 'connection', connection: connection.view }); };
  return {
    get config() { return config; }, writes, methods: computerSettingsMethods, service, update,
    failRead(value) { failRead = value; }, failWrite(value) { failWrite = value; },
    holdRead() { holdRead = true; }, releaseRead() { releaseRead?.(); releaseRead = undefined; },
    get readHeld() { return !!releaseRead; },
    takeControl() { update({ readOnly: false }); return connection.view; },
    async request(request) {
      const reply = { requestId: request.id, kind: 'config', config: structuredClone(config) };
      if (request.kind === 'getConfig') {
        if (failRead) throw Error('Fixture config unavailable');
        if (holdRead) { holdRead = false; await new Promise(resolve => { releaseRead = resolve; }); }
        return reply;
      }
      if (request.kind === 'models') return { requestId: request.id, kind: 'models', provider: request.provider,
        models: request.provider === 'claude' ? [
          { id: 'haiku-5.5', label: 'Haiku 5.5', efforts: ['low', 'medium', 'high'] },
          { id: 'sonnet-5.5', label: 'Sonnet 5.5', efforts: ['low', 'medium', 'high', 'max'] },
          { id: 'opus-5.5', label: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'max'] },
        ] : [
          { id: 'gpt-6-luna', label: 'GPT-6 Luna', efforts: ['low', 'medium', 'high'] },
          { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', efforts: ['low', 'medium', 'high', 'xhigh'] },
          { id: 'gpt-6-astra', label: 'GPT-6 Astra', efforts: ['low', 'high', 'xhigh'] },
        ] };
      if (request.kind !== 'setConfig') return;
      if (failWrite) throw Error('Fixture save rejected');
      writes.push(request);
      config = { ...config, ...request.patch, capabilities: { ...config.capabilities, ...request.patch.capabilities } };
      if (request.restart) {
        setTimeout(() => update({ daemonConnected: false }), 80);
        setTimeout(() => update({ daemonConnected: true }), 300);
      }
      return { ...reply, config: structuredClone(config), needsRestart: request.restart, restarting: request.restart };
    },
  };
}
