import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test, { beforeEach } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The real pending store; only keychain I/O is replaced.
const require = createRequire(import.meta.url);
const secureStorePath = require.resolve('expo-secure-store');
const saved = new Map<string, string>();
require.cache[secureStorePath] = {
  id: secureStorePath,
  filename: secureStorePath,
  loaded: true,
  exports: {
    getItemAsync: async (key: string) => saved.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      saved.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      saved.delete(key);
    },
  },
} as NodeModule;
const { usePendingInviteStore }: typeof import('../stores/pendingInviteStore') =
  require('../stores/pendingInviteStore');

const native = (name: string) => {
  const Component = (props: any) => React.createElement(name, props, props.children);
  Component.displayName = name;
  return Component;
};

/** Transpile a production file and run it against the given dependencies. */
function load(path: string, mocks: Record<string, unknown>, fallback?: unknown): any {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports: any = {};
  runInNewContext(output, {
    exports,
    // Errors thrown by the mocks have to pass `instanceof Error` inside the new context.
    Error,
    require: (name: string) => {
      if (name in mocks) return mocks[name];
      assert.ok(fallback, `Unexpected dependency: ${name}`);
      return fallback;
    },
  });
  return exports;
}

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function screen(path: string, hooks: Record<string, unknown>, auth: { isSignedIn: boolean }) {
  const routes: unknown[] = [];
  const alerts: unknown[][] = [];
  const router = {
    push: (to: unknown) => routes.push(['push', to]),
    replace: (to: unknown) => routes.push(['replace', to]),
  };
  const ui = Object.fromEntries(
    ['Host', 'List', 'Section', 'HStack', 'VStack', 'Spacer', 'Button', 'Image', 'Text'].map(
      (name) => [name, native(name)],
    ),
  );
  const base: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsx,
    'react-native': { Alert: { alert: (...args: unknown[]) => alerts.push(args) } },
    '@expo/ui/swift-ui': ui,
    '@/lib/ui/modifiers': new Proxy(
      { shapes: { rectangle: () => ({}) } },
      { get: (known: any, name) => known[name] ?? (() => ({})) },
    ),
  };
  const mocks = {
    ...base,
    '@/components/native/LinkLanding': load('../components/native/LinkLanding.tsx', base),
    'expo-router': {
      Stack: { Screen: () => null },
      useLocalSearchParams: () => ({ token: 'tok' }),
      useRouter: () => router,
    },
    '@clerk/clerk-expo': { useAuth: () => ({ ...auth, isLoaded: true }) },
    '@/components/native/Monogram': { Monogram: () => null },
    '@/components/native/OrgChips': { OrgRoleChip: () => null },
    '@/api/client': { ApiError },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/hooks/useOrganizations': hooks,
    '@/lib/reportContent': { openContentReport: () => {} },
    '@/stores/pendingInviteStore': {
      usePendingInviteStore: (select: any) => select(usePendingInviteStore.getState()),
    },
  };
  const Screen = load(path, mocks).default;
  let tree: ReactTestRenderer;
  const textOf = (node: ReactTestInstance | string): string =>
    typeof node === 'string' ? node : node.children.map(textOf).join('');
  return {
    routes,
    alerts,
    async mount() {
      await act(async () => {
        tree = create(<Screen />);
      });
    },
    text: () =>
      tree.root.findAllByType('Text' as any).map(textOf).join('\n'),
    async press(label: string) {
      const button = tree.root
        .findAllByType('Button' as any)
        .find((node) => node.props.label === label || textOf(node) === label);
      assert.ok(button, `Missing ${label}`);
      await act(async () => button.props.onPress());
    },
  };
}

function joinScreen({
  signedIn = true,
  data,
  error = null,
  result = { status: 'requested' } as { status: string } | Error,
}: {
  signedIn?: boolean;
  data?: Record<string, unknown>;
  error?: Error | null;
  result?: { status: string } | Error;
}) {
  const posted: string[] = [];
  const previews: unknown[][] = [];
  let refetches = 0;
  const s = screen(
    '../app/join/[token].tsx',
    {
      useJoinPreview: (...args: unknown[]) => {
        previews.push(args);
        return { data, error, refetch: async () => refetches++ };
      },
      useJoinByLink: () => ({
        isPending: false,
        mutateAsync: async (token: string) => {
          posted.push(token);
          if (result instanceof Error) throw result;
          return result;
        },
      }),
    },
    { isSignedIn: signedIn },
  );
  return { ...s, posted, previews, refetches: () => refetches };
}

const acme = { name: 'Acme', handle: 'acme', avatarUrl: null };
const asMember = { ...acme, id: 'org', memberCount: 2, requestPending: false };
const pending = () => usePendingInviteStore.getState().joinToken;

beforeEach(() => {
  usePendingInviteStore.setState({ token: null, joinToken: null, hasHydrated: true });
});

test('signed out: names the organization and parks the token on the way to sign up', async () => {
  const s = joinScreen({ signedIn: false, data: { ...acme, joinMode: 'request' } });
  await s.mount();

  assert.deepEqual(s.previews[0], ['tok', false]);
  assert.match(s.text(), /Ask to join Acme/);
  assert.equal(pending(), null);
  await s.press('Create an account');

  assert.equal(pending(), 'tok');
  assert.deepEqual(JSON.parse(JSON.stringify(s.routes)), [
    ['push', { pathname: '/(auth)/sign-in', params: { step: 'sign-up' } }],
  ]);
  assert.deepEqual(s.posted, []);
  assert.deepEqual(JSON.parse(saved.get('lucidity-pending-invite')!).state, {
    token: null,
    joinToken: 'tok',
  });
});

test('signed in: nothing is requested until the tap, then the screen says it is waiting', async () => {
  usePendingInviteStore.getState().setPendingJoin('tok');
  const s = joinScreen({ data: { ...asMember, joinMode: 'request' } });
  await s.mount();
  assert.deepEqual(s.posted, []);

  await s.press('Ask to join Acme');

  assert.deepEqual(s.posted, ['tok']);
  assert.match(s.text(), /You've asked to join Acme/);
  assert.equal(pending(), null);
});

test('an auto-join link joins and offers the organization', async () => {
  const s = joinScreen({
    data: { ...asMember, joinMode: 'auto_join' },
    result: { status: 'joined' },
  });
  await s.mount();
  await s.press('Join Acme');

  assert.match(s.text(), /You're in: Acme/);
  await s.press('Open Acme');
  assert.deepEqual(s.routes, [['replace', '/org/acme']]);
});

test('existing members and people already waiting are not offered the button again', async () => {
  const member = joinScreen({ data: { ...asMember, joinMode: 'invite_only' } });
  await member.mount();
  assert.match(member.text(), /You're already in Acme/);

  const waiting = joinScreen({
    data: { ...asMember, joinMode: 'request', requestPending: true },
  });
  await waiting.mount();
  assert.match(waiting.text(), /You've asked to join Acme/);
  assert.doesNotMatch(waiting.text(), /Ask to join/);
});

test('a reset link says so, and dismissing it forgets the token', async () => {
  usePendingInviteStore.getState().setPendingJoin('tok');
  const s = joinScreen({ error: new ApiError('gone', 404) });
  await s.mount();

  assert.match(s.text(), /This invite link isn't valid/);
  await s.press('Continue to Lucidity');
  assert.equal(pending(), null);
  assert.deepEqual(s.routes, [['replace', '/']]);
});

test('a failed load is not called a dead link and keeps the token', async () => {
  usePendingInviteStore.getState().setPendingJoin('tok');
  const s = joinScreen({ error: new Error('Network request failed') });
  await s.mount();

  assert.doesNotMatch(s.text(), /isn't valid/);
  await s.press('Try again');
  assert.equal(s.refetches(), 1);
  assert.equal(pending(), 'tok');
});

test('a refused join shows the server’s reason', async () => {
  usePendingInviteStore.getState().setPendingJoin('tok');
  const s = joinScreen({
    data: { ...asMember, joinMode: 'request' },
    result: new ApiError('Your access to this organization was removed. Ask an admin there.', 403),
  });
  await s.mount();
  await s.press('Ask to join Acme');

  assert.match(String(s.alerts[0]![1]), /access to this organization was removed/);
  assert.equal(pending(), 'tok');
});

test('emailed invitations still park their own token', async () => {
  const s = screen(
    '../app/invite/[token].tsx',
    {
      useInvitationPreview: () => ({
        data: { status: 'pending', email: 'a@b.test', role: 'member', organization: acme },
        isLoading: false,
        error: null,
      }),
      useAcceptInvitation: () => ({ isPending: false }),
    },
    { isSignedIn: false },
  );
  await s.mount();
  await s.press('I already have one');

  assert.equal(usePendingInviteStore.getState().token, 'tok');
  assert.equal(pending(), null);
});

test('after signing in, the tabs send you back to the join link', async () => {
  usePendingInviteStore.getState().setPendingJoin('tok');
  const consent: boolean[] = [];
  const ready = (state: object) => (select: any) => select(state);
  const Redirect = native('Redirect');
  const TabLayout = load(
    '../app/(tabs)/_layout.tsx',
    {
      react: React,
      'react/jsx-runtime': jsx,
      'expo-router': { Redirect, useSegments: () => [], usePathname: () => '/' },
      '@clerk/clerk-expo': { useAuth: () => ({ userId: 'user' }) },
      '@/hooks/useAiConsent': { useAiConsentPrompt: (on: boolean) => consent.push(on) },
      '@/stores/navPrefsStore': {
        useNavPrefsStore: ready({ hasOnboarded: false, hasHydrated: true }),
      },
      '@/stores/pendingInviteStore': {
        usePendingInviteStore: (select: any) => select(usePendingInviteStore.getState()),
      },
      '@/stores/pendingTaskShareStore': {
        usePendingTaskShareStore: ready({ target: null, hasHydrated: true }),
      },
      '@/stores/pendingCodingActivityStore': {
        usePendingCodingActivityStore: ready({ target: null, hydrated: true }),
      },
    },
    // The tab shell never renders while a redirect is pending.
    {},
  ).default;

  let tree: ReactTestRenderer;
  await act(async () => {
    tree = create(<TabLayout />);
  });

  assert.equal(tree!.root.findByType('Redirect' as any).props.href, '/join/tok');
  assert.deepEqual(consent, [false]);
});
