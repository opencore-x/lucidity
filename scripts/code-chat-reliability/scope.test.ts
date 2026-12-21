import assert from 'node:assert/strict';
import test from 'node:test';
import { assertWorkspaceIsolation } from './scope.js';

test('scope audit fails when a valid request is also rendered in a different workspace', () => {
  const expected = new Map([['first', 'alpha'], ['second', 'beta'], ['foreign', null]]);
  const alpha = { workspace: 'alpha', requestIds: new Set(['first']) };
  const beta = { workspace: 'beta', requestIds: new Set(['second']) };
  assert.equal(assertWorkspaceIsolation([alpha, beta], expected), 4);
  assert.throws(() => assertWorkspaceIsolation([alpha, { ...beta, requestIds: new Set(['second', 'first']) }], expected),
    /first projected into a foreign workspace/);
  assert.throws(() => assertWorkspaceIsolation([{ ...alpha, requestIds: new Set(['first', 'foreign']) }, beta], expected),
    /foreign projected into a foreign workspace/);
  assert.throws(() => assertWorkspaceIsolation([alpha], expected), /missing workspace.*beta/);
});
