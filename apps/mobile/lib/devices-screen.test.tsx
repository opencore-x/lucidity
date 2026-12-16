import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import ts from 'typescript';
import { groupAccountDevices, type AccountDevice } from '@lucidity/shared';
import { deviceStatus, groupStatus, removalMessage } from '../components/native/deviceSettingsText';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const textOf = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');

// Render production screen logic without a native client or account. Native layout is not
// simulated: these checks protect refresh, disclosure, rename and destructive-action wiring.
function fixture(android: boolean) {
  const device: AccountDevice = { id: 'computer', installationId: 'studio', name: 'Studio computer', role: 'computer', kind: 'desktop',
    current: true, sharedCredential: true, inControl: true, connected: true,
    createdAt: '2026-11-22T07:00:00Z', lastSeenAt: '2026-11-22T07:00:00Z', appVersion: 'windows-x64-0.1.0-long-build-reference' };
  const requests: unknown[] = [];
  const alerts: any[][] = [];
  let reject = false;
  let refreshes = 0;
  const state = { data: { devices: [device], newDevices: [device.id] }, isPending: false, isFetching: false,
    busy: false, error: null as null | Error, mutationError: undefined as string | undefined,
    refetch: async () => { refreshes++; },
    act: async (action: unknown) => { requests.push(action); if (reject) throw new Error('Offline'); },
  };
  const native = (name: string) => {
    const Component = (props: any) => React.createElement(name, props, props.children);
    Component.displayName = name;
    return Component;
  };
  const Label = native('DisclosureLabel');
  const DisclosureGroup = Object.assign(function Disclosure(props: any) {
    const [open, setOpen] = React.useState(false);
    const children = React.Children.toArray(props.children);
    return <>{children.filter((child: any) => child.type === Label)}
      <button onClick={() => setOpen(!open)} />
      {open && children.filter((child: any) => child.type !== Label)}</>;
  }, { Label });
  const useNativeState = (value: string) => React.useRef({ value, get() { return this.value; } }).current;
  const controls = Object.fromEntries(['Button', 'HStack', 'Image', 'Section', 'Text', 'TextField', 'VStack', 'Host', 'TextInput'].map(name => [name, native(name)]));
  const palette = { foreground: '#fff', muted: '#aaa', card: '#222', separator: '#333' };
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { Alert: { alert: (...args: any[]) => alerts.push(args) }, ...Object.fromEntries(['Text', 'View', 'Pressable'].map(name => [name, native(name)])) },
    '@expo/ui/swift-ui': { ...controls, DisclosureGroup, useNativeState },
    '@expo/ui': { ...controls, useNativeState }, '@expo/ui/jetpack-compose': { Column: native('Column'), Text: native('Text') },
    'lucide-react-native': Object.fromEntries(['Monitor', 'Smartphone', 'Tablet', 'ChevronDown', 'ChevronRight'].map(name => [name, native(name)])),
    './ListScreen': { ListScreen: ({ children, headerRight }: any) => <>{headerRight?.()}{children}</>, underTitle: () => ({}) },
    './HeaderGlassButton': { HeaderGlassButton: native('HeaderRefresh') }, './ListBottomInset': { ListBottomInset: () => null },
    '@/hooks/useAccountDevices': { useAccountDevices: () => state },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/lib/androidTheme': { SURFACES: { dark: palette } },
    '@/lib/theme': { THEME: { dark: { destructive: '#f00' } }, hslToHex: (color: string) => color },
    '@/lib/ui/modifiers': Object.fromEntries(['accessibilityLabel', 'buttonStyle', 'disabled', 'font', 'foregroundStyle', 'frame', 'padding'].map(name => [name, (value: any) => ({ [name]: value })])),
    '@lucidity/shared': { groupAccountDevices },
    './deviceSettingsText': { deviceStatus, groupStatus, removalMessage },
  };
  const output = ts.transpileModule(readFileSync(new URL(`../components/native/DevicesScreen${android ? '.android' : ''}.tsx`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports: any = {};
  runInNewContext(output, { exports, require: (name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`); return mocks[name];
  } });
  const Screen = exports.default;
  let tree: ReactTestRenderer;
  return { state, requests, alerts, device, reject: () => { reject = true; }, refreshes: () => refreshes,
    async mount() { await act(async () => { tree = create(<Screen />); }); },
    async rerender() { await act(async () => { tree.update(<Screen />); }); },
    async dispose() { await act(async () => tree.unmount()); },
    tree: () => tree,
    async expand(index = 0) { await act(async () => tree.root.findAllByType((android ? 'Pressable' : 'button') as any)[index]?.props[android ? 'onPress' : 'onClick']()); },
    async press(label: string) { await act(async () => {
      const button = tree.root.findAllByType('Button' as any).find(node => node.props.label === label || textOf(node) === label);
      assert.ok(button, `Missing ${label}`); button.props.onPress();
    }); },
  };
}

for (const android of [false, true]) {
  const platform = android ? 'Android' : 'iOS';
  test(`${platform}: refresh remains available after failure and does not duplicate in-flight reads`, async () => {
    const f = fixture(android); await f.mount();
    const header = () => f.tree().root.findByType('HeaderRefresh' as any);
    await act(async () => header().props.onPress()); assert.equal(f.refreshes(), 1);
    f.state.isFetching = true; await f.rerender(); assert.equal(header().props.loading, true);
    await act(async () => header().props.onPress()); assert.equal(f.refreshes(), 1);
    f.state.isFetching = false; f.state.error = new Error('Offline'); await f.rerender();
    await f.press('Try again'); assert.equal(f.refreshes(), 2);
    assert.match(textOf(f.tree().root), /Studio computer/);
    await f.dispose();
  });
  test(`${platform}: device details disclose metadata and removal still requires explicit confirmation`, async () => {
    const f = fixture(android); await f.mount();
    assert.doesNotMatch(textOf(f.tree().root), /windows-x64/);
    await f.expand(); assert.match(textOf(f.tree().root), /windows-x64/);
    await f.press(android ? 'Remove Studio computer' : 'Remove device');
    assert.equal(f.requests.length, 0);
    assert.match(f.alerts[0][1], /Other integrations using that key will also disconnect/);
    assert.match(f.alerts[0][1], /device you are using now/);
    await act(async () => f.alerts[0][2][1].onPress());
    assert.equal(JSON.stringify(f.requests), JSON.stringify([{ kind: 'remove', id: 'computer' }]));
    await f.dispose();
  });
  test(`${platform}: failed rename retains the field for retry and review is explicit`, async () => {
    const f = fixture(android); await f.mount(); await f.expand();
    await f.press(android ? 'Rename Studio computer' : 'Rename');
    const input = () => f.tree().root.findByType((android ? 'TextInput' : 'TextField') as any);
    const value = android ? input().props.value : input().props.text;
    value.value = 'Editing room'; f.reject(); await f.press('Save name');
    assert.equal((android ? input().props.value : input().props.text).value, 'Editing room');
    assert.equal(JSON.stringify(f.requests), JSON.stringify([{ kind: 'rename', id: 'computer', name: 'Editing room' }]));
    await f.press('Cancel'); assert.equal(f.tree().root.findAllByType((android ? 'TextInput' : 'TextField') as any).length, 0);
    assert.match(textOf(f.tree().root), /New sign-in/);
    await f.press('Mark as reviewed'); assert.equal(JSON.stringify(f.requests[1]), JSON.stringify({ kind: 'review' }));
    await f.dispose();
  });
  test(`${platform}: linked Macs have one entry with distinct agent and app removal actions`, async () => {
    const f = fixture(android);
    f.state.data.devices.push({
      ...f.device, id: 'desktop', installationId: 'desktop-install', role: 'access', name: 'Studio desktop app',
      computerGroupId: f.device.id, current: false, sharedCredential: false, inControl: false,
    });
    await f.mount();
    assert.match(textOf(f.tree().root), /2 sign-ins/);
    assert.doesNotMatch(textOf(f.tree().root), /Studio desktop app/);
    await f.expand();
    assert.match(textOf(f.tree().root), /Agent computer/);
    assert.match(textOf(f.tree().root), /App sign-in/);
    await f.expand(2);
    await f.press(android ? 'Remove Studio desktop app' : 'Remove device');
    assert.equal(f.alerts[0][0], 'Remove Studio desktop app?');
    assert.equal(f.requests.length, 0);
    await act(async () => f.alerts[0][2][1].onPress());
    assert.equal(JSON.stringify(f.requests), JSON.stringify([{ kind: 'remove', id: 'desktop' }]));
    await f.dispose();
  });
}
