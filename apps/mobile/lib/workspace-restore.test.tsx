import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { RoomSnapshot } from './roomClient';
import { useWorkspaceRestore } from '../hooks/useWorkspaceRestore';
import * as connState from '../components/native/connState';
import * as workspaceMenu from './worktree-menu';
import { codeConnectionDetails, type CodeConnectionInput } from '@lucidity/shared';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const compile = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const diagnostics = {} as typeof import('../components/native/roomDiag');
const modules: Record<string, unknown> = {
  react: React,
  'react/jsx-runtime': jsx,
  'react-native': { View: 'View', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' },
  '@lucidity/shared': { codeConnectionDetails },
  '@/lib/perfMeter': {},
  '@/lib/roomClient': {},
};
new Function('exports', 'require', compile('../components/native/roomDiag.tsx'))(diagnostics, (name: string) => {
  assert.ok(name in modules, `Unexpected module ${name}`);
  return modules[name];
});
const { DiagDot, GREEN, AMBER, RED } = diagnostics;
const healthy = { status: 'open', daemonConnected: true, lastTurnDropped: false } as RoomSnapshot;
const healthySnapshot = () => healthy;
const noop = () => {};
const empty = () => ({});

function codeScreen(connection: () => RoomSnapshot, load: () => Promise<void>, focused: () => boolean) {
  const computer = { account: 'fixture-account', presence: { computer: { id: 'mini' } } };
  const worktrees = { state: { workers: {} }, refreshWorkers: noop, setViewingWorker: noop, selectedWorker: () => null };
  const screenModules: Record<string, unknown> = {
    ...modules,
    'react-native': { View: 'ScreenView', Platform: { OS: 'ios' } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0 }) },
    'expo-router': {
      Stack: { Screen: ({ options }: { options: { headerLeft: () => React.ReactNode } }) => options.headerLeft() },
      useFocusEffect: (effect: React.EffectCallback) => React.useEffect(() => focused() ? effect() : undefined, [effect, focused()]),
      useRouter: empty, useLocalSearchParams: empty,
    },
    '@clerk/clerk-expo': { useAuth: () => ({ userId: computer.account, isSignedIn: true }) },
    '@lucidity/shared': { sessionProvider: noop, githubRepository: noop },
    '@/components/native/StatusBanner': { ...connState, StatusBanner: 'StatusBanner' },
    '@/components/native/RoomDiagnostics': { DiagDot, RoomDiagnostics: 'RoomDiagnostics' },
    '@/hooks/useWorktreesContext': { useWorktreesState: () => ({ ...worktrees,
      restoringWorkspaces: useWorkspaceRestore(connection().daemonConnected ? 'mini' : undefined, load),
    }) },
    '@/lib/pairedLanViewing': { useViewedLanConversation: noop },
    '@/hooks/useLucidAsk': { EMPTY_MESSAGES: [], useLucid: () => ({
      ...connection(), getSnapshot: connection, activeRepo: 'example', openRepos: ['example'],
      getCodeConnection: () => ({
        identity: 'current', relay: connection().status === 'open' ? 'connected' : 'disconnected',
        presence: { type: 'presence', daemonConnected: connection().daemonConnected },
      }),
      repos: [], sessions: {}, prs: {}, checkoutContexts: {}, needsAttention: [],
      modeFor: () => 'in-place', setViewing: noop, refreshPrs: noop, providerOf: noop,
    }) },
    '@/lib/historyPages': { historyKey: noop, useOlderHistory: noop },
    '@/lib/worktree-sync': { worktreeActivity: noop },
    '@/lib/worktree-menu': workspaceMenu,
    '@/lib/codeTaskLinks': { CodeTaskLinkContext: React.createContext(null), createCodeTaskLinks: () => ({ cancel: noop }), taskIdentifierResolver: noop },
    '@/lib/codeReferences': { CodeReferenceContext: React.createContext(null) },
    '@/stores/pendingCodingActivityStore': { usePendingCodingActivityStore: noop },
    '@/lib/codingProgressNotification': { viewCodingConversation: noop },
    '@/lib/chat-transcript': { stoppableTurn: noop },
    '@/components/native/ChatBeam': { ChatBeam: noop },
    '@/components/native/ChatGlow': { ChatGlow: noop },
    '@/components/code/ChatSwitchTransition': { ChatSwitchTransition: noop },
    '@/components/code/ConversationOverviewSheet': { ConversationOverviewSheet: noop },
    '@/components/code/overviewHeader': { getOverviewHeaderOptions: empty },
    '@/hooks/useConversationOverview': { useConversationOverview: empty },
    '@/stores/envStore': { useEnvStore: noop },
    '@/stores/computerStore': { useComputerAvailability: empty, useComputerStore: (select: (state: typeof computer) => unknown) => select(computer) },
    '@/components/native/lucidChat': { shortRepo: (id: string) => id, CloneRepoSheet: noop },
    '@/components/native/SessionActionsMenu': { inPlaceSupportOf: noop },
    '@/components/native/PrIndicator': { PrListSheet: noop },
    '@/stores/chatStopStore': { useRegisterChatStop: noop },
    '@/components/native/GitHubMark': { useGitHubMarkUri: noop, usePullRequestMarkUri: noop },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }), useThemeColors: empty },
    '@/lib/theme': { COLORS: { dark: { background: '#000' } } },
    '@/lib/layout': { layout: {} },
    '@/stores/computerDraftStore': { useComputerDraftStore: Object.assign(noop, { getState: empty }) },
    '@/components/tabbar/chrome': { useChromeInsets: empty },
    '@/hooks/useVoiceInput': { useVoiceInput: empty },
    '@/hooks/useSpeakReply': { useSpeakReply: () => ({ stop: noop }) },
    '@/hooks/useShellCommands': { useShellCommands: noop },
    '@/hooks/useCodeMessageReply': { useCodeMessageReply: noop },
  };
  const exports = {} as { default: React.ComponentType };
  new Function('exports', 'require', compile('../app/(tabs)/(code)/index.tsx'))(
    exports, (name: string) => screenModules[name] ?? {},
  );
  return exports.default;
}

function Indicator({ computer, load, getSnapshot = healthySnapshot, onPress = noop }: {
  computer?: string;
  load: () => Promise<void>;
  getSnapshot?: () => RoomSnapshot;
  onPress?: () => void;
}) {
  const restoring = useWorkspaceRestore(computer, load);
  return <DiagDot getSnapshot={getSnapshot} onPress={onPress} restoringWorkspaces={restoring} />;
}

function button(view: ReactTestRenderer) {
  return view.root.find(node => String(node.type) === 'Pressable');
}

function state(view: ReactTestRenderer) {
  const indicator = button(view).children[0];
  assert.ok(indicator && typeof indicator !== 'string');
  return String(indicator.type) === 'ActivityIndicator' ? 'restoring' : indicator.props.style.backgroundColor;
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const load = new Promise<void>((success, failure) => { resolve = success; reject = failure; });
  return { load: () => load, resolve, reject };
}

test('the diagnostics button keeps its size and tap action through fast, slow and failed restores', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let view!: ReactTestRenderer;
  const read = deferred();
  let opened = 0;
  const onPress = () => { opened += 1; };
  await act(async () => { view = create(<Indicator computer="mini" load={read.load} onPress={onPress} />); });
  t.after(() => act(() => view.unmount()));
  const initialStyle = button(view).props.style;
  assert.equal(state(view), GREEN);
  await act(async () => read.resolve());
  await act(async () => t.mock.timers.tick(400));
  assert.equal(state(view), GREEN);

  for (const settle of ['resolve', 'reject'] as const) {
    const delayed = deferred();
    await act(async () => view.update(<Indicator computer="mini" load={delayed.load} onPress={onPress} />));
    await act(async () => t.mock.timers.tick(249));
    assert.equal(state(view), GREEN);
    await act(async () => t.mock.timers.tick(1));
    assert.equal(state(view), 'restoring');
    assert.deepEqual(button(view).props.style, initialStyle);
    assert.equal(button(view).props.accessibilityRole, 'button');
    assert.match(button(view).props.accessibilityLabel, /restoring workspaces/);
    assert.equal(button(view).props['aria-busy'], true);
    await act(() => button(view).props.onPress());
    await act(async () => settle === 'resolve' ? delayed.resolve() : delayed.reject(new Error('Offline')));
    assert.equal(state(view), GREEN);
    assert.equal(button(view).props['aria-busy'], false);
  }
  assert.equal(opened, 2);
});

test('disconnect clears the indicator and a previous computer cannot settle a newer restoration', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let view!: ReactTestRenderer;
  const mini = deferred(), macbook = deferred();
  await act(async () => { view = create(<Indicator computer="mini" load={mini.load} />); });
  t.after(() => act(() => view.unmount()));
  await act(async () => t.mock.timers.tick(300));
  assert.equal(state(view), 'restoring');
  await act(async () => view.update(<Indicator computer="macbook" load={macbook.load} />));
  assert.equal(state(view), GREEN);
  await act(async () => t.mock.timers.tick(300));
  await act(async () => mini.resolve());
  assert.equal(state(view), 'restoring');
  await act(async () => view.update(<Indicator load={mini.load} />));
  assert.equal(state(view), GREEN);
  await act(async () => macbook.resolve());
  assert.equal(state(view), GREEN);
});

test('connection warnings take priority and clearing them reveals the still-active restore', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const read = deferred();
  let view!: ReactTestRenderer;
  let snap: RoomSnapshot = { ...healthy, lastTurnDropped: true };
  const getSnapshot = () => snap;
  await act(async () => { view = create(<Indicator computer="mini" load={read.load} getSnapshot={getSnapshot} />); });
  t.after(() => act(() => view.unmount()));
  await act(async () => t.mock.timers.tick(250));
  assert.equal(state(view), AMBER);
  snap = { ...healthy, yielded: 'rejected' };
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(state(view), AMBER);
  snap = { ...healthy, status: 'closed' };
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(state(view), RED);
  snap = healthy;
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(state(view), 'restoring');
  await act(async () => read.resolve());
  assert.equal(state(view), GREEN);
});

test('Code diagnostics distinguish a relay drop from explicit offline presence', async t => {
  const snap = { ...healthy, daemonConnected: false, machine: 'Fixture Mac' };
  const lan: CodeConnectionInput = {
    identity: 'current', relay: 'reconnecting', presenceFresh: false,
    presence: { type: 'presence', daemonConnected: true },
    direct: [{ route: 'lan', state: 'verified', verifiedUntil: Infinity }],
  };
  const offline: CodeConnectionInput = {
    identity: 'current', relay: 'connected', presenceFresh: true, direct: [],
    presence: { type: 'presence', daemonConnected: false, runtime: null,
      computer: { id: 'fixture', name: 'Fixture Mac', pairedAt: '2026-01-01T00:00:00Z', lastSeenAt: '2026-01-01T00:00:00Z' } },
  };
  // The raw socket diagnostics retain their previous wording for non-Code callers.
  assert.match(diagnostics.healthVerdict(snap, 100, false, false).text, /Mac offline/);
  const result = diagnostics.codeConnectionSummary(offline, snap, 100);
  assert.equal(result.verdict.text, 'Unavailable through relay');
  assert.equal(result.verdict.text, result.rows[0]?.value);
  assert.equal(diagnostics.codeRelayNote(offline, snap, false, false), 'Computer absent from the relay room');
  const cases: [CodeConnectionInput | undefined, string][] = [
    [lan, 'Verified on local network'],
    [offline, 'Unavailable through relay'],
    [{ ...lan, direct: [{ route: 'lan', state: 'verified', verifiedUntil: 0 }] }, 'Last local check is stale'],
    [{ ...lan, direct: [{ route: 'lan', state: 'denied' }] }, 'Local access could not be verified'],
    [{ ...lan, direct: [], presenceFresh: false, presence: { type: 'presence', daemonConnected: true } }, 'Reachability unknown'],
    [{ ...lan, identity: 'revoked' }, 'Access needs verification'],
    [undefined, 'Reachability unknown'],
  ];
  const dot = (value: CodeConnectionInput | undefined) =>
    <DiagDot onPress={noop} getSnapshot={() => healthy} getCodeConnection={() => value} restoringWorkspaces />;
  let view!: ReactTestRenderer;
  await act(async () => { view = create(dot(lan)); });
  t.after(() => act(() => view.unmount()));
  for (const [input, headline] of cases) {
    const summary = diagnostics.codeConnectionSummary(input, healthy, 100);
    assert.equal(summary.verdict.text, headline);
    assert.equal(summary.rows[0]?.value, headline);
    assert.equal(summary.rows[3]?.value, input?.identity === 'revoked' ? 'Access needs verification' : 'Send access unconfirmed');
    await act(async () => view.update(dot(input)));
    assert.notEqual(state(view), GREEN);
    assert.notEqual(state(view), 'restoring');
    assert.ok(view.root.findByType('Pressable' as never).props.accessibilityLabel.includes(headline));
  }
});

test('the Code header shows a 450 ms reconnect restore while the outage banner is still debounced', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let snap: RoomSnapshot = { ...healthy, status: 'closed', daemonConnected: false, closeCode: 1006 };
  let focused = true;
  const Screen = codeScreen(() => snap, () => new Promise(resolve => setTimeout(resolve, 450)), () => focused);
  let view!: ReactTestRenderer;
  await act(() => { view = create(<Screen />); });
  t.after(() => act(() => view.unmount()));
  const banner = () => view.root.find(node => String(node.type) === 'StatusBanner').props.state;
  await act(() => t.mock.timers.tick(600));
  assert.equal(state(view), RED);
  assert.equal(banner(), 'unreachable');

  snap = healthy;
  const render = () => act(() => view.update(<Screen />));
  await render();
  await act(() => t.mock.timers.tick(249));
  assert.equal(state(view), GREEN);
  await act(() => t.mock.timers.tick(1));
  assert.equal(state(view), 'restoring');
  assert.equal(banner(), 'unreachable');

  snap = { ...healthy, lastTurnDropped: true };
  await render();
  assert.equal(state(view), AMBER);
  snap = healthy;
  focused = false;
  await render();
  assert.equal(state(view), GREEN);
  focused = true;
  await render();
  assert.equal(state(view), 'restoring');

  await act(() => t.mock.timers.tick(199));
  assert.equal(state(view), 'restoring');
  await act(async () => t.mock.timers.tick(1));
  assert.equal(state(view), GREEN);
  assert.equal(banner(), 'unreachable');
  await act(() => t.mock.timers.tick(150));
  assert.equal(banner(), 'healthy');
});
