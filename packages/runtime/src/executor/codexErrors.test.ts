import test from 'node:test';
import assert from 'node:assert/strict';
import { codexErrorKind, codexErrorText, codexTurnError } from './codexErrors.js';
import { claudeErrorKind } from './claudeAgent.js';
import { providerErrorFields } from './providerError.js';
import { providerFailure } from './health.js';

const modelBody = '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6-astra\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found","subreason":"model_not_in_accessible_catalog"}}';
const modelSentence = "The 'gpt-6-astra' model is not supported when using Codex with a ChatGPT account.";

test('a raw provider body becomes its sentence, keeping any prefix', () => {
  assert.equal(codexErrorText(modelBody), modelSentence);
  assert.equal(codexErrorText(`Error running remote compact task: ${modelBody}`), `Error running remote compact task: ${modelSentence}`);
});

test('plain text and unparseable bodies pass through unchanged', () => {
  assert.equal(codexErrorText('Codex turn failed.'), 'Codex turn failed.');
  assert.equal(codexErrorText('Bad config {not json}'), 'Bad config {not json}');
  assert.equal(codexErrorText('{"status":500}'), '{"status":500}');
});

test('a model the account cannot use keeps the body as detail', () => {
  const error = codexTurnError({ message: modelBody, codexErrorInfo: 'badRequest', additionalDetails: null }, 'failed');
  assert.equal(error.message, modelSentence);
  assert.deepEqual(providerErrorFields(error), { kind: 'model_unavailable', detail: modelBody, provider: 'codex' });
});

test('plain provider text carries a kind and no duplicate detail', () => {
  const error = codexTurnError({
    message: 'exceeded retry limit, last status: 429 Too Many Requests',
    codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 429 } },
    additionalDetails: null,
  }, 'failed');
  assert.deepEqual(providerErrorFields(error), { kind: 'busy', provider: 'codex' });
});

test('Codex error types map to kinds', () => {
  assert.equal(codexErrorKind('usageLimitExceeded'), 'usage_limit');
  assert.equal(codexErrorKind('unauthorized'), 'sign_in');
  assert.equal(codexErrorKind('contextWindowExceeded'), 'context_full');
  assert.equal(codexErrorKind('serverOverloaded'), 'busy');
  assert.equal(codexErrorKind({ httpConnectionFailed: { httpStatusCode: null } }), 'connection');
  assert.equal(codexErrorKind({ responseStreamDisconnected: { httpStatusCode: 401 } }), 'sign_in');
  assert.equal(codexErrorKind({ activeTurnNotSteerable: { turnKind: 'review' } }), undefined);
  assert.equal(codexErrorKind('other'), undefined);
  assert.equal(codexErrorKind(null), undefined);
});

test('Claude assistant error types map to kinds', () => {
  assert.equal(claudeErrorKind('authentication_failed'), 'sign_in');
  assert.equal(claudeErrorKind('rate_limit'), 'usage_limit');
  assert.equal(claudeErrorKind('overloaded'), 'busy');
  assert.equal(claudeErrorKind('model_not_found'), 'model_unavailable');
  assert.equal(claudeErrorKind('max_output_tokens'), undefined);
  assert.equal(claudeErrorKind(undefined), undefined);
});

test('provider health follows the kind instead of the wording', () => {
  const usage = codexTurnError({ message: 'Try again later.', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null }, 'failed');
  assert.equal(providerFailure(usage)?.problem, 'allowance');
  // A transient 429 mentions a rate limit but is not an exhausted allowance.
  const busy = codexTurnError({ message: 'rate limit exceeded', codexErrorInfo: 'rateLimitExceeded', additionalDetails: null }, 'failed');
  assert.equal(providerFailure(busy), undefined);
});
