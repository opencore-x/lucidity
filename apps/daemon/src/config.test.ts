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
  configView,
  writeConfigPatch,
  patchNeedsRestart,
  applyPatchInMemory,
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

test('loadConfig: effort is optional, undefined by default, honored and validated when present', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(
      loadConfig(path).effort,
      undefined,
      'absent → leaves the CLI default',
    );
  });
  withConfig({ apiKey: 'luc_test', effort: 'xhigh' }, (path) => {
    assert.equal(loadConfig(path).effort, 'xhigh');
  });
  withConfig({ apiKey: 'luc_test', effort: 'ultra' }, (path) => {
    assert.throws(
      () => loadConfig(path),
      /effort/,
      'an unknown level is rejected',
    );
  });
});

test('loadConfig: capabilities default to all-off (opt-in dial)', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.deepEqual(loadConfig(path).capabilities, {
      tasks: false,
      memory: false,
      connected: false,
    });
  });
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

// ---- Daemon Settings: config view + write (phone-driven config) -----------

test('configView: redacts secrets — apiKey/oauthToken never leave, only hasOauthToken', () => {
  withConfig(
    { apiKey: 'luc_secret', oauthToken: 'oat_secret', effort: 'xhigh' },
    (path) => {
      const view = configView(loadConfig(path)) as Record<string, unknown>;
      assert.equal('apiKey' in view, false, 'apiKey is not exposed');
      assert.equal('oauthToken' in view, false, 'oauthToken is not exposed');
      assert.equal(view.hasOauthToken, true);
      assert.equal(view.effort, 'xhigh');
      assert.equal(view.model, 'opus', 'default model surfaced');
    },
  );
});

test('configView: absent effort/timezone/notesPath surface as null (JSON-safe)', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    const view = configView(loadConfig(path));
    assert.equal(view.effort, null);
    assert.equal(view.timezone, null);
    assert.equal(view.notesPath, null);
    assert.equal(view.hasOauthToken, false);
  });
});

test('writeConfigPatch: merges editable keys, preserves untouched keys incl. secrets/repos, keeps chmod 600', () => {
  withConfig(
    {
      apiKey: 'luc_keepme',
      oauthToken: 'oat_keepme',
      model: 'opus',
      repos: [{ id: 'lucidity', path: '~/Projects/opencore/lucidity' }],
      capabilities: { tasks: true, memory: false },
    },
    (path) => {
      writeConfigPatch(path, {
        effort: 'max',
        model: 'haiku',
        capabilities: { memory: true },
      });
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(raw.effort, 'max', 'new key written');
      assert.equal(raw.model, 'haiku', 'existing key updated');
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
      assert.equal(reloaded.effort, 'max');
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
        model: 'haiku',
        effort: 'max',
        reflect: false,
        allowInPlace: false,
      }),
      false,
    );
    // Same briefingTime re-saved → not a change.
    assert.equal(patchNeedsRestart(cfg, { briefingTime: '08:00' }), false);
    // Changed boot-wired field → restart.
    assert.equal(patchNeedsRestart(cfg, { briefingTime: '09:00' }), true);
    assert.equal(patchNeedsRestart(cfg, { delivery: 'stdout' }), true);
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
        effort: 'low',
        reflect: false,
        briefingTime: '07:30',
        capabilities: { tasks: true },
      });
      assert.equal(cfg.effort, 'low');
      assert.equal(cfg.reflect, false);
      assert.equal(cfg.briefingTime, '07:30');
      assert.deepEqual(
        cfg.capabilities,
        { tasks: true, memory: false, connected: false },
        'memory/connected preserved',
      );
    },
  );
});
