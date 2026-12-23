import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import * as React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import { AGENT_PREVIEW_LINES } from './agentMessagePresentation';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
function load(platform: string) {
  const file = `../components/native/ExpandableAgentMessage${platform === 'android' ? '.android' : ''}.tsx`;
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: any = {};
  runInNewContext(code, { exports, require(name: string) {
    if (name === 'react' || name === 'react/jsx-runtime') return require(name);
    if (name === '@expo/ui/swift-ui' || name === 'react-native') return { Text: 'Text', VStack: 'VStack', View: 'View', Button: 'Button', Pressable: 'Pressable' };
    if (name === '@/lib/ui/modifiers') return new Proxy({}, {
      get: (_, name) => name === 'shapes'
        ? { rectangle: () => ({ name: 'rectangle' }) }
        : (value: unknown) => ({ name, value }),
    });
    if (name === '@/lib/fonts') return { FONTS: { regular: 'regular', medium: 'medium' } };
    if (name === '@/lib/agentMessagePresentation') return { AGENT_PREVIEW_LINES };
    throw new Error(`Unmocked ${name}`);
  } });
  return exports.ExpandableAgentMessage;
}
for (const platform of ['ios', 'android']) {
  test(`${platform}: twenty lines stay collapsed until explicit expansion, and collapse again`, async () => {
    const Component = load(platform);
    let root: any;
    await act(async () => { root = create(<Component text={Array.from({ length: 20 }, (_, i) => `Line ${i + 1}`).join('\n')} color="#fff" />); });
    const limit = () => {
      const text = root.root.findAllByType('Text')[0];
      return platform === 'android' ? text.props.numberOfLines : text.props.modifiers.find((m: any) => m.name === 'lineLimit').value;
    };
    const button = () => root.root.findByType(platform === 'android' ? 'Pressable' : 'Button');
    assert.equal(limit(), 10);
    assert.equal(button().findByType('Text').props.children, 'Read more');
    await act(async () => button().props.onPress());
    assert.equal(limit(), undefined);
    assert.equal(button().findByType('Text').props.children, 'Show less');
    await act(async () => button().props.onPress());
    assert.equal(limit(), 10);
    await act(async () => root.unmount());
  });
  test(`${platform}: native wrapping can reveal Read more for a long single paragraph`, async () => {
    const Component = load(platform);
    let root: any;
    await act(async () => { root = create(<Component text="A paragraph whose native wrapping is measured." color="#000" />); });
    const buttons = () => root.root.findAllByType(platform === 'android' ? 'Pressable' : 'Button');
    assert.equal(buttons().length, 0);
    const texts = root.root.findAllByType('Text');
    await act(async () => {
      if (platform === 'android') texts[1].props.onTextLayout({ nativeEvent: { lines: Array(20) } });
      else {
        texts[0].props.modifiers.find((m: any) => m.name === 'onGeometryChange').value({ height: 240 });
        texts[1].props.modifiers.find((m: any) => m.name === 'onGeometryChange').value({ height: 480 });
      }
    });
    assert.equal(buttons().length, 1);
    await act(async () => root.unmount());
  });
}
