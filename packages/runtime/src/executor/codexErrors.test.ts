import test from 'node:test';
import assert from 'node:assert/strict';
import { codexErrorText, codexTurnError } from './codexErrors.js';
import { providerFailure } from './health.js';

const modelBody = '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6-astra\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found","subreason":"model_not_in_accessible_catalog"}}';

test('a raw provider body becomes its sentence', () => {
  assert.equal(
    codexErrorText(modelBody),
    "The 'gpt-6-astra' model is not supported when using Codex with a ChatGPT account. Choose another model in this conversation’s settings.",
  );
});

test('a prefix before the body is kept', () => {
  assert.equal(
    codexErrorText(`Error running remote compact task: ${modelBody}`),
    "Error running remote compact task: The 'gpt-6-astra' model is not supported when using Codex with a ChatGPT account. Choose another model in this conversation’s settings.",
  );
});

test('plain text and unparseable bodies pass through unchanged', () => {
  assert.equal(codexErrorText('Codex turn failed.'), 'Codex turn failed.');
  assert.equal(codexErrorText('Bad config {not json}'), 'Bad config {not json}');
  assert.equal(codexErrorText('{"status":500}'), '{"status":500}');
});

test('provider health still classifies from the raw body', () => {
  const error = codexTurnError('{"error":{"message":"Try again later.","code":"usage_limit_reached"}}');
  assert.equal(error.message, 'Try again later.');
  assert.equal(providerFailure(error)?.problem, 'allowance');
});
