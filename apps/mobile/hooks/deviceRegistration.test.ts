import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const registrationSource = ts.transpileModule(
  readFileSync(new URL('../components/DeviceRegistration.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText;

function mount(platform: 'ios' | 'android') {
  let changeState: ((state: string) => void) | undefined;
  let removed = false;
  let refetches = 0;
  const toasts: { message: string; open: () => void }[] = [];
  const routes: string[] = [];
  const cleanups: (() => void)[] = [];
  const mocks: Record<string, unknown> = {
    react: {
      useRef: (current: unknown) => ({ current }),
      useEffect: (effect: () => void | (() => void)) => {
        const cleanup = effect();
        if (cleanup) cleanups.push(cleanup);
      },
    },
    'react-native': {
      Platform: { OS: platform },
      AppState: {
        currentState: 'active',
        addEventListener: (_event: string, listener: (state: string) => void) => {
          changeState = listener;
          return { remove: () => { removed = true; } };
        },
      },
    },
    'expo-router': { useRouter: () => ({ push: (route: string) => routes.push(route) }) },
    '@/hooks/useAccountDevices': {
      useAccountDevices: () => ({
        data: { devices: [{ id: 'fixture', name: 'Travel iPad' }], newDevices: ['fixture'] },
        refetch: () => { refetches++; },
      }),
    },
    '@/stores/toastStore': {
      useToastStore: { getState: () => ({
        visible: false,
        showToast: (message: string, open: () => void) => toasts.push({ message, open }),
      }) },
    },
  };
  const exports = {} as typeof import('../components/DeviceRegistration');
  runInNewContext(registrationSource, { exports, require: (name: string) => {
    if (!(name in mocks)) throw Error(`Unexpected module: ${name}`);
    return mocks[name];
  } });
  exports.DeviceRegistration();
  return { toasts, routes, activate: (state: string) => changeState?.(state), refetches: () => refetches,
    unmount: () => { cleanups.forEach(cleanup => cleanup()); return removed; } };
}

test('iPhone refreshes in the foreground without showing a sign-in toast', () => {
  const registration = mount('ios');
  assert.equal(registration.toasts.length, 0);
  registration.activate('background');
  registration.activate('active');
  assert.equal(registration.refetches(), 1);
  assert.equal(registration.unmount(), true);
});

test('Android keeps the Review toast and foreground refresh', () => {
  const registration = mount('android');
  assert.equal(registration.toasts[0]?.message, 'New sign-in: Travel iPad');
  registration.toasts[0]?.open();
  assert.deepEqual(registration.routes, ['/devices']);
  registration.activate('active');
  assert.equal(registration.refetches(), 1);
});
