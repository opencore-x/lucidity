import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  chmodSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import {
  loadConfig,
  missingConfigMessage,
  configView,
  writeConfigPatch,
  persistNormalizedConfig,
  patchNeedsRestart,
  applyPatchInMemory,
  chatAgentFromConfig,
} from './config.js';

function withConfig(json: unknown, fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'luc-cfg-'));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(json));
  chmodSync(path, 0o600); // silence the loose-permission warning
  try {
    fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('fallback is automatic for new and upgraded configs, including writes from older clients', () => {
  for (const backgroundFallback of [undefined, false, true]) {
    withConfig({ apiKey: 'luc_test', backgroundFallback }, path => {
      const config = loadConfig(path);
      assert.equal(config.backgroundFallback, true);
      assert.equal(configView(config).backgroundFallback, true);
      persistNormalizedConfig(config, path);
      assert.equal(JSON.parse(readFileSync(path, 'utf8')).backgroundFallback, true);
      assert.equal(persistNormalizedConfig(config, path), false);
      writeConfigPatch(path, { backgroundFallback: false });
      applyPatchInMemory(config, { backgroundFallback: false });
      assert.equal(JSON.parse(readFileSync(path, 'utf8')).backgroundFallback, true);
      assert.equal(configView(config).backgroundFallback, true);
      assert.equal(loadConfig(path).backgroundFallback, true);
    });
  }
});

test('agent exchange budget is an optional positive number of milliseconds', () => {
  withConfig({ apiKey: 'luc_test' }, path => assert.equal(loadConfig(path).agentExchangeBudgetMs, undefined));
  withConfig({ apiKey: 'luc_test', agentExchangeBudgetMs: 25_000 }, path =>
    assert.equal(loadConfig(path).agentExchangeBudgetMs, 25_000));
  for (const agentExchangeBudgetMs of [0, -1, null, 1.5, '1000', 86_400_001]) {
    withConfig({ apiKey: 'luc_test', agentExchangeBudgetMs }, path =>
      assert.throws(() => loadConfig(path), /agentExchangeBudgetMs/));
  }
});

test('provider session budgets are optional, independent, and support disabling retention', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => assert.equal(loadConfig(path).sessionRetention, undefined));
  withConfig({ apiKey: 'luc_test', sessionRetention: {
    codex: { maxIdleSessions: 6, idleTtlMs: 600000 }, claude: { maxIdleSessions: 0 },
  } }, (path) => assert.deepEqual(loadConfig(path).sessionRetention, {
    codex: { maxIdleSessions: 6, idleTtlMs: 600000 }, claude: { maxIdleSessions: 0, idleTtlMs: 180000 },
  }));
});

test('provider session budgets reject invalid shapes, typos and unbounded values', () => {
  for (const sessionRetention of [null, [], 1, { other: {} }, { codex: null }, { claude: [] },
    { codex: { typo: 3 } }, { codex: { maxIdleSessions: '4' } }, { codex: { idleTtlMs: null } },
    { claude: { maxIdleSessions: -1 } }, { claude: { maxIdleSessions: 33 } },
    { codex: { idleTtlMs: 3600001 } }, { codex: { idleTtlMs: 0.5 } }]) {
    withConfig({ apiKey: 'luc_test', sessionRetention }, (path) =>
      assert.throws(() => loadConfig(path), /sessionRetention/));
  }
});

test('speech selection persists and applies live without changing chat or requiring restart', () => {
  withConfig({ apiKey: 'luc_test', chatModel: 'chat-model' }, (path) => {
    const config = loadConfig(path);
    assert.equal(configView(config).sttModel, 'parakeet-tdt-0.6b-v2');
    const patch = { sttModel: 'parakeet-tdt-0.6b-v3' };
    assert.equal(patchNeedsRestart(config, patch), false);
    writeConfigPatch(path, patch);
    applyPatchInMemory(config, patch);
    assert.equal(configView(config).sttModel, patch.sttModel);
    assert.equal(loadConfig(path).sttModel, patch.sttModel);
    assert.equal(config.chatModel, 'chat-model');
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).apiKey, 'luc_test');
  });
});

test('loadConfig: notesPath is optional and undefined by default', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(loadConfig(path).notesPath, undefined);
  });
});

test('loadConfig: notesPath expands ~ and stays distinct from the memory vaultPath', () => {
  withConfig({ apiKey: 'luc_test', notesPath: '~/Notes' }, (path) => {
    const c = loadConfig(path);
    assert.equal(c.notesPath, join(homedir(), 'Notes'));
    assert.notEqual(c.notesPath, c.vaultPath);
  });
});

test('loadConfig: effort pairs defer to the provider by default, are honored and validated', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    const cfg = loadConfig(path);
    assert.equal(cfg.chatEffort, 'auto', 'chat defers to provider effort');
    assert.equal(cfg.codeEffort, 'auto', 'code defers to provider effort');
  });
  withConfig(
    { apiKey: 'luc_test', chatEffort: 'medium', codeEffort: 'xhigh' },
    (path) => {
      const cfg = loadConfig(path);
      assert.equal(cfg.chatEffort, 'medium');
      assert.equal(cfg.codeEffort, 'xhigh');
    },
  );
  withConfig({ apiKey: 'luc_test', chatEffort: 'ultra' }, (path) => {
    assert.throws(
      () => loadConfig(path),
      /chatEffort/,
      'an unknown level is rejected',
    );
  });
});

test('loadConfig: tasks and memory default off, automations always on', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.deepEqual(loadConfig(path).capabilities, {
      tasks: false,
      memory: false,
      connected: false,
      automations: true,
    });
  });
});

test('patchNeedsRestart: an automations capability patch never asks for a restart', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(patchNeedsRestart(loadConfig(path), { capabilities: { automations: false } }), false);
  });
});

test('loadConfig: a stored automations value is ignored', () => {
  for (const automations of [false, true, 'no']) {
    withConfig({ apiKey: 'luc_test', capabilities: { automations } }, (path) => {
      assert.equal(loadConfig(path).capabilities.automations, true);
    });
  }
});

test('loadConfig: scheduled work preserves legacy behavior and honors setup opt-out', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(loadConfig(path).scheduledWork, true);
  });
  for (const scheduledWork of [true, false]) {
    withConfig({ apiKey: 'luc_test', scheduledWork }, (path) => {
      assert.equal(loadConfig(path).scheduledWork, scheduledWork);
    });
  }
});

test('loadConfig: capabilities honor explicit true and ignore unknown keys', () => {
  withConfig(
    {
      apiKey: 'luc_test',
      capabilities: { tasks: true, memory: true, bogus: true },
    },
    (path) => {
      assert.deepEqual(loadConfig(path).capabilities, {
        tasks: true,
        memory: true,
        connected: false,
        automations: true,
      });
    },
  );
});

test('loadConfig: a non-object capabilities value is rejected', () => {
  withConfig({ apiKey: 'luc_test', capabilities: 'on' }, (path) => {
    assert.throws(() => loadConfig(path), /capabilities/);
  });
});

test('loadConfig: allowInPlace defaults on, and only an explicit false turns it off', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(
      loadConfig(path).allowInPlace,
      true,
      'absent → in-place coding is offered',
    );
  });
  withConfig({ apiKey: 'luc_test', allowInPlace: false }, (path) => {
    assert.equal(loadConfig(path).allowInPlace, false);
  });
  withConfig({ apiKey: 'luc_test', allowInPlace: 'yes' }, (path) => {
    assert.equal(
      loadConfig(path).allowInPlace,
      false,
      'a non-boolean is not a yes',
    );
  });
});

// ---- Puny God: agentMode + shellCwd + chatAgentFromConfig (task #330) ------

test('loadConfig: agentMode defaults off; shellCwd defaults to ~/Projects', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    const c = loadConfig(path);
    assert.equal(c.agentMode, 'off');
    assert.equal(c.shellCwd, join(homedir(), 'Projects'));
  });
});

test('loadConfig: agentMode honored when set; an unknown value is rejected', () => {
  withConfig({ apiKey: 'luc_test', agentMode: 'auto' }, (path) => {
    assert.equal(loadConfig(path).agentMode, 'auto');
  });
  withConfig({ apiKey: 'luc_test', agentMode: 'yolo' }, (path) => {
    assert.throws(() => loadConfig(path), /agentMode/);
  });
});

test('loadConfig: shellCwd expands ~ and honors a custom path', () => {
  withConfig({ apiKey: 'luc_test', shellCwd: '~/code' }, (path) => {
    assert.equal(loadConfig(path).shellCwd, join(homedir(), 'code'));
  });
});

test('chatAgentFromConfig: off → undefined (the caged default)', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(chatAgentFromConfig(loadConfig(path)), undefined);
  });
});

test('chatAgentFromConfig: auto + existing cwd → auto permission mode in that cwd', () => {
  withConfig(
    { apiKey: 'luc_test', agentMode: 'auto', shellCwd: tmpdir() },
    (path) => {
      assert.deepEqual(chatAgentFromConfig(loadConfig(path)), {
        permissionMode: 'auto',
        cwd: tmpdir(),
      });
    },
  );
});

test('chatAgentFromConfig: danger maps to bypass-permissions', () => {
  withConfig(
    { apiKey: 'luc_test', agentMode: 'danger', shellCwd: tmpdir() },
    (path) => {
      assert.equal(
        chatAgentFromConfig(loadConfig(path))?.permissionMode,
        'bypassPermissions',
      );
    },
  );
});

test('chatAgentFromConfig: a missing shellCwd fails safe to undefined (chat stays tool-less)', () => {
  withConfig(
    {
      apiKey: 'luc_test',
      agentMode: 'auto',
      shellCwd: '/no/such/dir/lucid-puny-god',
    },
    (path) => {
      assert.equal(chatAgentFromConfig(loadConfig(path)), undefined);
    },
  );
});

test('agentMode: restart-wired (changed → restart), and applyPatchInMemory mutates it', () => {
  withConfig({ apiKey: 'luc_test', agentMode: 'off' }, (path) => {
    const cfg = loadConfig(path);
    assert.equal(patchNeedsRestart(cfg, { agentMode: 'off' }), false);
    assert.equal(patchNeedsRestart(cfg, { agentMode: 'auto' }), true);
    applyPatchInMemory(cfg, { agentMode: 'auto' });
    assert.equal(cfg.agentMode, 'auto');
    assert.equal(configView(cfg).agentMode, 'auto');
  });
});

test('writeConfigPatch: agentMode is an editable key that persists', () => {
  withConfig({ apiKey: 'luc_test', agentMode: 'off' }, (path) => {
    writeConfigPatch(path, { agentMode: 'auto' });
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).agentMode, 'auto');
    assert.equal(loadConfig(path).agentMode, 'auto');
  });
});

test('batchInstructions: live, editable, and the default stays unsaved', async () => {
  const { DEFAULT_BATCH_INSTRUCTIONS } = await import('@lucidity/shared');
  withConfig({ apiKey: 'luc_test' }, (path) => {
    const cfg = loadConfig(path);
    assert.equal(configView(cfg).batchInstructions, DEFAULT_BATCH_INSTRUCTIONS);
    assert.equal(patchNeedsRestart(cfg, { batchInstructions: 'Push once a day.' }), false);
    writeConfigPatch(path, { batchInstructions: 'Push once a day.' });
    applyPatchInMemory(cfg, { batchInstructions: 'Push once a day.' });
    assert.equal(loadConfig(path).batchInstructions, 'Push once a day.');
    assert.equal(configView(cfg).batchInstructions, 'Push once a day.');
    writeConfigPatch(path, { batchInstructions: DEFAULT_BATCH_INSTRUCTIONS });
    applyPatchInMemory(cfg, { batchInstructions: DEFAULT_BATCH_INSTRUCTIONS });
    assert.equal('batchInstructions' in JSON.parse(readFileSync(path, 'utf8')), false);
    assert.equal(cfg.batchInstructions, undefined);
  });
});

// ---- Daemon Settings: config view + write (phone-driven config) -----------

test('configView: redacts secrets — apiKey/oauthToken never leave, only hasOauthToken', () => {
  withConfig(
    { apiKey: 'luc_secret', oauthToken: 'oat_secret', codeEffort: 'xhigh' },
    (path) => {
      const view = configView(loadConfig(path)) as Record<string, unknown>;
      assert.equal('apiKey' in view, false, 'apiKey is not exposed');
      assert.equal('oauthToken' in view, false, 'oauthToken is not exposed');
      assert.equal(view.hasOauthToken, true);
      assert.equal(view.codeEffort, 'xhigh');
      assert.equal(
        view.codeModel,
        'default',
        'provider default coding model surfaced',
      );
      assert.equal(
        view.chatModel,
        'default',
        'provider default chat model surfaced',
      );
    },
  );
});

test('loadConfig: legacy top-level model/effort migrate into Coding while Chat uses its own loadout', () => {
  withConfig({ apiKey: 'luc_test', model: 'sonnet', effort: 'max' }, (path) => {
    const view = configView(loadConfig(path));
    assert.equal(view.codeModel, 'sonnet', 'legacy model → codeModel');
    assert.equal(view.codeEffort, 'max', 'legacy effort → codeEffort');
    assert.equal(
      view.chatModel,
      'default',
      'the older client still sees automatic selection for a model family',
    );
    assert.equal(view.chatEffort, 'medium');
    assert.equal(view.modelLoadouts?.chat[0]?.model, 'haiku');
  });
});

test('persistNormalizedConfig: rewrites a legacy config to the two-model schema on disk, drops model/effort, idempotent', () => {
  withConfig(
    { apiKey: 'luc_test', model: 'sonnet', effort: 'max', agentMode: 'auto' },
    (path) => {
      const changed = persistNormalizedConfig(loadConfig(path), path);
      assert.equal(changed, true, 'a legacy file is rewritten');
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal('model' in raw, false, 'legacy model dropped');
      assert.equal('effort' in raw, false, 'legacy effort dropped');
      assert.equal(raw.codeModel, 'sonnet', 'legacy model → codeModel');
      assert.equal(raw.codeEffort, 'max', 'legacy effort → codeEffort');
      assert.equal(raw.chatModel, 'default');
      assert.equal(raw.chatEffort, 'auto');
      assert.equal(raw.agentMode, 'auto', 'unrelated keys preserved');
      assert.equal(raw.apiKey, 'luc_test', 'secret preserved');
      if (process.platform !== 'win32') {
        assert.equal(statSync(path).mode & 0o777, 0o600, 'file stays 0600');
      }
      // Second pass is a no-op — writes at most once per upgrade.
      assert.equal(
        persistNormalizedConfig(loadConfig(path), path),
        false,
        'an already-normalized file is left untouched',
      );
    },
  );
});

test('configView: defaults + absent timezone/notesPath surface as expected (JSON-safe)', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    const view = configView(loadConfig(path));
    assert.equal(view.chatEffort, 'medium');
    assert.equal(view.codeEffort, 'high');
    assert.equal(view.codeProvider, 'codex');
    assert.equal(view.timezone, null);
    assert.equal(view.notesPath, null);
    assert.equal(view.hasOauthToken, false);
  });
});

test('writeConfigPatch: never stores an automations capability', () => {
  withConfig({ apiKey: 'luc_test', capabilities: { tasks: true } }, (path) => {
    writeConfigPatch(path, { capabilities: { automations: false, memory: true } });
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).capabilities, { tasks: true, memory: true });
  });
});

test('writeConfigPatch: merges editable keys, preserves untouched keys incl. secrets/repos, keeps chmod 600', () => {
  withConfig(
    {
      apiKey: 'luc_keepme',
      oauthToken: 'oat_keepme',
      codeModel: 'opus',
      repos: [{ id: 'lucidity', path: '~/Projects/opencore/lucidity' }],
      capabilities: { tasks: true, memory: false },
    },
    (path) => {
      writeConfigPatch(path, {
        codeEffort: 'max',
        codeModel: 'haiku',
        chatModel: 'sonnet',
        capabilities: { memory: true },
      });
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(raw.codeEffort, 'max', 'new key written');
      assert.equal(raw.codeModel, 'haiku', 'existing key updated');
      assert.equal(raw.chatModel, 'sonnet', 'chat pair written independently');
      assert.equal(raw.apiKey, 'luc_keepme', 'secret preserved');
      assert.equal(raw.oauthToken, 'oat_keepme', 'secret preserved');
      assert.deepEqual(
        raw.repos,
        [{ id: 'lucidity', path: '~/Projects/opencore/lucidity' }],
        'repos untouched',
      );
      assert.deepEqual(
        raw.capabilities,
        { tasks: true, memory: true },
        'capabilities shallow-merged, tasks kept',
      );
      if (process.platform !== 'win32') {
        assert.equal(statSync(path).mode & 0o777, 0o600, 'file stays 0600');
      }
      // The written file still loads cleanly with the new values.
      const reloaded = loadConfig(path);
      assert.equal(reloaded.codeEffort, 'max');
      assert.equal(reloaded.chatModel, 'sonnet');
      assert.equal(reloaded.capabilities.memory, true);
    },
  );
});

test('patchNeedsRestart: live fields never force a restart; boot-wired fields do only when changed', () => {
  withConfig({ apiKey: 'luc_test', briefingTime: '08:00' }, (path) => {
    const cfg = loadConfig(path);
    // Live-only patch → no restart.
    assert.equal(
      patchNeedsRestart(cfg, {
        chatModel: 'haiku',
        chatEffort: 'low',
        codeModel: 'opus',
        codeEffort: 'max',
        reflect: false,
        allowInPlace: false,
      }),
      false,
    );
    // Same briefingTime re-saved → not a change.
    assert.equal(patchNeedsRestart(cfg, { briefingTime: '08:00' }), false);
    // Changed boot-wired field → restart.
    assert.equal(patchNeedsRestart(cfg, { briefingTime: '09:00' }), true);
    // `delivery` has no value in this config, and its DEFAULT is platform-dependent:
    // 'macos' on darwin, 'stdout' everywhere else. So a hardcoded 'stdout' here is a
    // change on a Mac and a no-op on a Linux runner — which is why this passed
    // locally and failed in CI. Ask the config what it resolved to and patch to the
    // other one, which pins both directions instead of one.
    const otherDelivery = cfg.delivery === 'macos' ? 'stdout' : 'macos';
    assert.equal(patchNeedsRestart(cfg, { delivery: cfg.delivery }), false);
    assert.equal(patchNeedsRestart(cfg, { delivery: otherDelivery }), true);
    assert.equal(
      patchNeedsRestart(cfg, { capabilities: { tasks: true } }),
      true,
    );
  });
});

test('applyPatchInMemory: mutates live + boot-wired fields; capabilities shallow-merge keeps others', () => {
  withConfig(
    { apiKey: 'luc_test', capabilities: { tasks: false, memory: false } },
    (path) => {
      const cfg = loadConfig(path);
      applyPatchInMemory(cfg, {
        chatEffort: 'low',
        codeModel: 'sonnet',
        reflect: false,
        briefingTime: '07:30',
        capabilities: { tasks: true, automations: false },
      });
      assert.equal(cfg.chatEffort, 'low');
      assert.equal(cfg.codeModel, 'sonnet');
      assert.equal(cfg.reflect, false);
      assert.equal(cfg.briefingTime, '07:30');
      assert.deepEqual(
        cfg.capabilities,
        { tasks: true, memory: false, connected: false, automations: true },
        'memory/connected preserved and automations stay on',
      );
    },
  );
});

test('Codex supports ultra and provider changes replace incompatible defaults atomically', async () => {
  const { normalizeProviderPatch } = await import('./config.js');
  withConfig(
    { apiKey: 'luc_test', codeProvider: 'codex', codeEffort: 'ultra' },
    (path) => {
      const config = loadConfig(path);
      assert.equal(config.codeModel, 'default');
      assert.equal(config.codeEffort, 'ultra');
      const patch = normalizeProviderPatch(config, { codeProvider: 'claude' });
      assert.deepEqual(patch.modelLoadouts?.code[0], {
        provider: 'claude', selection: 'model', model: 'default', effort: 'auto',
      });
      assert.equal(patch.codeProvider, 'claude');
      assert.equal(patch.codeEffort, 'auto');
      assert.throws(
        () => normalizeProviderPatch(config, { chatEffort: 'ultra' }),
        /chatEffort/,
      );
    },
  );
});

test('a missing config points a new user at setup instead of printing a sample file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'luc-cfg-'));
  try {
    const path = join(dir, 'config.json');
    assert.throws(() => loadConfig(path), (error: Error) => {
      assert.match(error.message, /not connected to Lucidity yet/);
      assert.match(error.message, /lucidity setup/);
      assert.doesNotMatch(error.message, /luc_xxx|localhost:3001/);
      return true;
    });
    writeFileSync(join(dir, 'setup-pending.json'), '{}');
    assert.match(missingConfigMessage(path), /setup did not finish/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preserves saved models on upgrade and round-trips loadouts and older settings writes', async () => {
  const { normalizeProviderPatch } = await import('./config.js');
  withConfig({ apiKey: 'luc_test', codeProvider: 'codex', codeModel: 'gpt-6-astra', codeEffort: 'high' }, path => {
    const config = loadConfig(path);
    const loadouts = configView(config).modelLoadouts!;
    assert.deepEqual(loadouts.chat.map(slot => [slot.provider, slot.model, slot.effort]),
      [['claude', 'haiku', 'medium'], ['codex', 'luna', 'medium']]);
    assert.deepEqual(loadouts.code[0], {
      provider: 'codex', selection: 'model', model: 'gpt-6-astra', effort: 'high',
    });
    const patch = normalizeProviderPatch(config, { modelLoadouts: {
      ...loadouts, code: [...loadouts.code].reverse(), voice: [...loadouts.chat].reverse(),
    } });
    writeConfigPatch(path, patch);
    applyPatchInMemory(config, patch);
    assert.deepEqual(configView(loadConfig(path)), configView(config));
    assert.equal(configView(config).codeProvider, 'claude');
    const legacy = normalizeProviderPatch(config, { codeModel: 'opus', codeEffort: 'medium' });
    assert.equal(legacy.modelLoadouts?.code[0]?.model, 'opus');
    assert.equal(legacy.modelLoadouts?.code[1]?.model, 'gpt-6-astra');
    assert.deepEqual(legacy.modelLoadouts?.voice, patch.modelLoadouts?.voice);
  });
});
