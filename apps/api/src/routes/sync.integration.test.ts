import test, { beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createPublicKey, verify } from 'node:crypto';
import {
  ALICE,
  BOB,
  as,
  hasDb,
  resetDatabase,
  setTestEnv,
} from '../test/harness.js';

describe(
  'PowerSync credentials',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let app: ReturnType<typeof import('../app.js').createApp>['app'];
    let previous: { endpoint: string | undefined; key: string | undefined };
    afterEach(() => {
      for (const [name, value] of Object.entries({
        POWERSYNC_URL: previous.endpoint,
        POWERSYNC_PRIVATE_KEY: previous.key,
      })) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    beforeEach(async () => {
      setTestEnv();
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
      });
      previous = {
        endpoint: process.env.POWERSYNC_URL,
        key: process.env.POWERSYNC_PRIVATE_KEY,
      };
      process.env.POWERSYNC_URL = 'https://sync.example.test';
      process.env.POWERSYNC_PRIVATE_KEY = privateKey
        .export({ format: 'pem', type: 'pkcs8' })
        .toString();
      const { db } = await import('../lib/db.js');
      await resetDatabase(
        db as unknown as { execute: (query: string) => Promise<unknown> },
      );
      app = (await import('../app.js')).createApp().app;
    });

    test('tokens name the authenticated Lucidity account and verify with public JWKS', async () => {
      const credentials = await as(app, ALICE)(
        'POST',
        '/api/sync/credentials',
        { userId: BOB.id },
      );
      assert.equal(credentials.status, 200);
      assert.equal(credentials.body.userId, ALICE.id);
      const keys = await (await app.request('/api/sync/keys')).json();
      assert.equal(keys.keys.length, 1);
      assert.equal(keys.keys[0].d, undefined);
      const [header, payload, signature] = credentials.body.token.split('.');
      assert.equal(
        JSON.parse(Buffer.from(header, 'base64url').toString()).kid,
        keys.keys[0].kid,
      );
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      assert.equal(claims.sub, ALICE.id);
      assert.equal(claims.aud, 'lucidity-sync');
      assert.equal(claims.exp - claims.iat, 300);
      assert.equal(
        verify(
          'RSA-SHA256',
          Buffer.from(`${header}.${payload}`),
          createPublicKey({ key: keys.keys[0], format: 'jwk' }),
          Buffer.from(signature, 'base64url'),
        ),
        true,
      );
    });

    test('anonymous callers receive no sync token', async () => {
      const response = await app.request('/api/sync/credentials', {
        method: 'POST',
      });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).token, undefined);
    });

    test('an unconfigured instance fails explicitly instead of returning unusable credentials', async () => {
      delete process.env.POWERSYNC_PRIVATE_KEY;
      const response = await as(app, ALICE)('POST', '/api/sync/credentials');
      assert.equal(response.status, 503);
      assert.equal(response.body.code, 'SYNC_NOT_CONFIGURED');
    });
  },
);
