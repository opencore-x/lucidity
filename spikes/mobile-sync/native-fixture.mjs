import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

// This fixture verifies HTTP retries and receipts. Real API/CDC authorization is
// exercised by the separate Postgres integration suite, never simulated here.
export async function startNativeFixture() {
  const receipts = new Map();
  const events = [];
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      const operationId = request.headers['x-lucidity-operation-id'];
      const mode = request.headers['x-native-fixture'];
      assert.equal(typeof operationId, 'string');
      assert.equal(request.headers['x-lucidity-sync-version'], '1');
      const fingerprint = createHash('sha256')
        .update(`${request.method} ${request.url}\n${body}`)
        .digest('hex');
      events.push({ operationId, mode, fingerprint });
      response.setHeader('content-type', 'application/json');
      if (mode === 'expired' || mode === 'rejected') {
        response.statusCode = mode === 'expired' ? 401 : 403;
        response.end(
          JSON.stringify({
            error:
              mode === 'expired'
                ? 'Fixture session expired'
                : 'Fixture sharing revoked',
          }),
        );
        return;
      }
      const previous = receipts.get(operationId);
      if (previous)
        assert.equal(previous, fingerprint, 'A retry changed its request');
      receipts.set(operationId, fingerprint);
      if (mode === 'lost-response' || mode === 'upgrade-lost-response') {
        response.destroy();
        return;
      }
      response.end(JSON.stringify({ operationId, accepted: true }));
    } catch (error) {
      response.statusCode = 500;
      response.end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((resolve) => server.listen(55387, '127.0.0.1', resolve));
  return {
    events,
    receipts,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
    verify() {
      for (const mode of ['lost-response', 'account-switch', 'upgrade-lost-response']) {
        const original = events.find((event) => event.mode === mode);
        assert(original, `Missing ${mode} request`);
        assert(
          events.some(
            (event) =>
              event.operationId === original.operationId &&
              event.mode === 'normal' &&
              event.fingerprint === original.fingerprint,
          ),
          `No identical retry after ${mode}`,
        );
      }
      assert(events.some((event) => event.mode === 'expired'));
      assert(events.some((event) => event.mode === 'rejected'));
    },
  };
}
