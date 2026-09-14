import test from 'node:test';
import assert from 'node:assert/strict';
import type { StartSSOFlowReturnType } from '@clerk/clerk-expo';
// These enums are pure JS; the package entry point initializes native modules in Node tests.
import { WebBrowserResultType } from 'expo-web-browser/build/WebBrowser.types';
import { createSocialSignInController, socialSignInErrorMessage } from './socialSignIn';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const cancelled: StartSSOFlowReturnType = {
  createdSessionId: null,
  authSessionResult: { type: WebBrowserResultType.CANCEL },
};
const noSecondFactor = () => {
  assert.fail('Unexpected second factor');
};
const redirect = 'lucidity://';

test('rapid taps across providers start only one browser and one Clerk attempt', async () => {
  const browser = deferred<StartSSOFlowReturnType>();
  let starts = 0;
  let resets = 0;
  const controller = createSocialSignInController(() => {
    resets++;
  });
  const startFlow = async () => {
    starts++;
    return browser.promise;
  };

  const first = controller.start('oauth_apple', startFlow, redirect, noSecondFactor);
  await controller.start('oauth_apple', startFlow, redirect, noSecondFactor);
  await controller.start('oauth_google', startFlow, redirect, noSecondFactor);
  await controller.start('oauth_github', startFlow, redirect, noSecondFactor);
  assert.equal(starts, 1);
  assert.equal(resets, 1, 'a duplicate tap must not dismiss the active browser');
  assert.equal(controller.getSnapshot().activeProvider, 'oauth_apple');
  browser.resolve(cancelled);
  await first;
  assert.deepEqual(controller.getSnapshot(), { activeProvider: null, error: null });
});

test('clears an orphaned iOS browser before opening the next provider', async () => {
  let nativeBrowserOpen = true;
  const controller = createSocialSignInController(() => {
    nativeBrowserOpen = false;
  });
  await controller.start(
    'oauth_apple',
    async (params) => {
      assert.equal(nativeBrowserOpen, false);
      assert.deepEqual(params, { strategy: 'oauth_apple', redirectUrl: redirect });
      return cancelled;
    },
    redirect,
    noSecondFactor
  );
  assert.equal(controller.getSnapshot().error, null);
});

test('keeps the lock until session activation finishes, even if the landing remounts', async () => {
  const activation = deferred<void>();
  const activating = deferred<void>();
  const controller = createSocialSignInController();
  const first = controller.start(
    'oauth_google',
    async () => ({
      createdSessionId: 'session_verified',
      authSessionResult: { type: 'success', url: redirect },
      setActive: async (params) => {
        assert.deepEqual(params, { session: 'session_verified' });
        activating.resolve();
        await activation.promise;
      },
    }),
    redirect,
    noSecondFactor
  );
  await activating.promise;
  const unsubscribe = controller.subscribe(() => {});
  unsubscribe();
  const remounted = controller.subscribe(() => {});
  await controller.start(
    'oauth_apple',
    async () => {
      assert.fail('A remounted landing must not start a second sign-in');
    },
    redirect,
    noSecondFactor
  );
  assert.equal(controller.getSnapshot().activeProvider, 'oauth_google');
  activation.resolve();
  await first;
  remounted();
  assert.equal(controller.getSnapshot().activeProvider, null);
});

test('cancellation unlocks the next attempt without an error', async () => {
  const controller = createSocialSignInController();
  for (const type of [WebBrowserResultType.CANCEL, WebBrowserResultType.DISMISS]) {
    await controller.start(
      'oauth_apple',
      async () => ({ ...cancelled, authSessionResult: { type } }),
      redirect,
      noSecondFactor
    );
    assert.deepEqual(controller.getSnapshot(), { activeProvider: null, error: null });
  }
  let attempts = 0;
  await controller.start(
    'oauth_google',
    async () => {
      attempts++;
      return cancelled;
    },
    redirect,
    noSecondFactor
  );
  assert.equal(attempts, 1);
});

test('a failed attempt gives a short error and releases the lock for a successful retry', async () => {
  const controller = createSocialSignInController();
  const nativeError = new Error(
    "FunctionCallException: Calling 'openAuthSessionAsync' failed. WebBrowserAlreadyOpenException: Another web browser is already open (WebBrowserModule.swift:61)"
  );
  await controller.start(
    'oauth_apple',
    async () => {
      throw nativeError;
    },
    redirect,
    noSecondFactor
  );
  assert.deepEqual(controller.getSnapshot(), {
    activeProvider: null,
    error: 'Close the other sign-in window, then try again.',
  });
  let activated = false;
  await controller.start(
    'oauth_apple',
    async () => ({
      createdSessionId: 'session_verified',
      authSessionResult: { type: 'success', url: redirect },
      setActive: async () => {
        activated = true;
      },
    }),
    redirect,
    noSecondFactor
  );
  assert.equal(activated, true);
  assert.deepEqual(controller.getSnapshot(), { activeProvider: null, error: null });
});

test('activation failures and browser-reset failures also release the lock', async () => {
  const controller = createSocialSignInController();
  await controller.start(
    'oauth_apple',
    async () => ({
      createdSessionId: 'session_verified',
      authSessionResult: { type: 'success', url: redirect },
      setActive: async () => {
        throw new Error('Internal session activation details');
      },
    }),
    redirect,
    noSecondFactor
  );
  assert.equal(controller.getSnapshot().activeProvider, null);
  assert.equal(
    controller.getSnapshot().error,
    'Could not sign in with Apple. Please try again or use email.'
  );
  const brokenReset = createSocialSignInController(() => {
    throw new Error('Native reset details');
  });
  await brokenReset.start('oauth_apple', async () => cancelled, redirect, noSecondFactor);
  assert.equal(brokenReset.getSnapshot().activeProvider, null);
});

test('preserves the second-factor flow instead of treating it as successful sign-in', async () => {
  const controller = createSocialSignInController();
  let opened = 0;
  await controller.start(
    'oauth_google',
    async () => ({
      createdSessionId: null,
      authSessionResult: { type: 'success', url: redirect },
      signIn: {
        status: 'needs_second_factor',
        supportedSecondFactors: [{ strategy: 'totp' }],
      } as StartSSOFlowReturnType['signIn'],
    }),
    redirect,
    () => {
      opened++;
    }
  );
  assert.equal(opened, 1);
  assert.deepEqual(controller.getSnapshot(), { activeProvider: null, error: null });
});

test('replaces unavailable-provider and unknown exceptions with actionable messages', () => {
  assert.equal(
    socialSignInErrorMessage(
      new Error('oauth_github does not match one of the allowed values for parameter strategy'),
      'oauth_github'
    ),
    'GitHub sign-in is unavailable right now. Try another option or use email.'
  );
  assert.equal(
    socialSignInErrorMessage(
      { errors: [{ code: 'form_param_format_invalid', meta: { paramName: 'strategy' } }] },
      'oauth_github'
    ),
    'GitHub sign-in is unavailable right now. Try another option or use email.'
  );
  assert.equal(
    socialSignInErrorMessage(new Error('Network request failed'), 'oauth_apple'),
    'Could not connect. Check your internet connection and try again.'
  );
  assert.equal(
    socialSignInErrorMessage({ code: 'unexpected_internal_error' }, 'oauth_google'),
    'Could not sign in with Google. Please try again or use email.'
  );
});
