import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authErrorMessage } from './authErrorMessage';
import { signInFollowUp, ssoFollowUp, unhandledSecondFactorMessage } from './signInOutcome';

const sensitive = 'secret-token@example.com FunctionCallException at WebBrowserModule.swift:61';

test('native exceptions, nested server details and unknown errors never become UI copy', () => {
  for (const error of [
    new Error(sensitive),
    { errors: [{ code: 'internal_clerk_error', message: sensitive, longMessage: sensitive }] },
    { code: sensitive, message: sensitive, stack: sensitive },
    { errors: [null, sensitive, 42], message: sensitive },
    { errors: sensitive },
    sensitive,
    null,
    undefined,
    42,
  ]) {
    assert.equal(
      authErrorMessage(error, 'sign-in'),
      'Could not sign in. Please try again or use another sign-in option.'
    );
  }
});

test('structured validation errors remain actionable without reflecting server text', () => {
  assert.equal(
    authErrorMessage(
      { errors: [{ code: 'form_code_incorrect', longMessage: sensitive }] },
      'verify-code'
    ),
    'That code is incorrect. Check it and try again.'
  );
  assert.match(
    authErrorMessage({ errors: [{ code: 'verification_expired' }] }, 'verify-code'),
    /new code/
  );
  assert.match(
    authErrorMessage({ errors: [{ code: 'form_identifier_exists' }] }, 'sign-up'),
    /signing in/
  );
  assert.match(
    authErrorMessage({ errors: [{ code: 'form_password_length_too_short' }] }, 'sign-up'),
    /longer password/
  );
});

test('unknown email and wrong password do not reveal which credential was wrong', () => {
  const messages = [
    'form_identifier_not_found',
    'form_password_incorrect',
    'form_password_or_identifier_incorrect',
  ].map((code) => authErrorMessage({ errors: [{ code }] }, 'sign-in'));
  assert.equal(new Set(messages).size, 1);
});

test('parameter metadata is allowlisted, never interpolated', () => {
  for (const meta of [{ paramName: 'email_address' }, { name: 'email_address' }]) {
    assert.equal(
      authErrorMessage({ errors: [{ code: 'form_param_format_invalid', meta }] }, 'sign-up'),
      'Enter a valid email address.'
    );
  }
  assert.equal(
    authErrorMessage(
      { errors: [{ code: 'form_param_format_invalid', meta: { name: sensitive } }] },
      'sign-up'
    ),
    'Could not create your account. Please try again.'
  );
});

test('network errors and rate limits have safe recovery guidance', () => {
  assert.match(
    authErrorMessage(new Error(`Network request failed ${sensitive}`), 'send-code'),
    /internet connection/
  );
  assert.match(
    authErrorMessage({ status: 429, message: sensitive }, 'send-code'),
    /Wait a few minutes/
  );
  assert.match(
    authErrorMessage(
      { errors: [{ code: 'too_many_requests', message: sensitive }] },
      'verify-code'
    ),
    /Wait a few minutes/
  );
});

test('password reset guidance depends on whether the user is signing in or choosing a password', () => {
  const error = { errors: [{ code: 'form_password_pwned', message: sensitive }] };
  assert.match(authErrorMessage(error, 'sign-in'), /Forgot your password/);
  assert.match(authErrorMessage(error, 'reset-password'), /different one/);
});

test('incomplete authentication outcomes keep statuses and missing field names out of the UI', () => {
  const follow = signInFollowUp({ status: 'needs_new_password', supportedSecondFactors: null });
  assert.equal(follow.kind, 'message');
  if (follow.kind === 'message') {
    assert.match(follow.message, /Forgot your password/);
    assert.doesNotMatch(follow.message, /needs_new_password|Clerk/);
  }
  assert.doesNotMatch(unhandledSecondFactorMessage(null), /Clerk|strategy/);
  const result = ssoFollowUp({
    signUp: { status: 'missing_requirements', missingFields: [sensitive], unverifiedFields: [] },
  } as unknown as Parameters<typeof ssoFollowUp>[0]);
  assert.equal(result.kind, 'message');
  if (result.kind === 'message') {
    assert.match(result.message, /email/);
    assert.doesNotMatch(result.message, /secret-token|missing_requirements/);
  }
});
