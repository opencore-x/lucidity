import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import * as React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
function loadBubble(platform: string) {
  const source = readFileSync(new URL('../components/chat/thread-screen.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source + '\nexports.Bubble = Bubble;', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: any = {};
  runInNewContext(code, {
    exports,
    require(name: string) {
      if (name === 'react' || name === 'react/jsx-runtime') return require(name);
      if (name === 'react-native')
        return {
          View: 'View',
          Text: 'Text',
          Pressable: 'Pressable',
          Platform: { OS: platform },
          useWindowDimensions: () => ({ width: 400, fontScale: 1 }),
        };
      if (name === '@expo/ui/community/menu') return { MenuView: 'MenuView' };
      if (name.endsWith('/TaskAssignmentNotice'))
        return { TaskAssignmentNotice: 'TaskAssignmentNotice' };
      if (name === '@/lib/theme') return { COLORS: { dark: { foreground: '#fff' } } };
      if (name === '@/lib/fonts') return { FONTS: { regular: 'regular' } };
      return {};
    },
  });
  return exports.Bubble;
}

test('Android assignment and reply links keep direct touches and the correct report callback', async () => {
  const Bubble = loadBubble('android');
  for (const link of [{ taskId: 'task-1' }, { replyToId: 'message-1' }]) {
    let reports = 0;
    const props = {
      message: { id: 'incoming', content: 'Review', ...link },
      mine: false,
      scheme: 'dark',
      focused: false,
      onOpen() {},
      onReport: () => reports++,
    };
    let root: any;
    await act(async () => {
      root = create(React.createElement(Bubble, props));
    });
    assert.equal(root.root.findAllByType('MenuView').length, 0);
    const report = root.root
      .findAllByType('Pressable')
      .find((p: any) =>
        p.findAllByType('Text').some((t: any) => t.props.children === 'Report message'),
      );
    assert.ok(report);
    await act(async () => report.props.onPress());
    assert.equal(reports, 1);
    await act(async () => root.unmount());
  }
});

test('ordinary Android messages and iOS assignment notices retain native report menus', async () => {
  for (const [platform, taskId] of [
    ['android', undefined],
    ['ios', 'task-1'],
  ]) {
    const Bubble = loadBubble(platform!);
    let reports = 0;
    let root: any;
    await act(async () => {
      root = create(
        React.createElement(Bubble, {
          message: { id: 'incoming', content: 'Review', taskId },
          mine: false,
          scheme: 'dark',
          focused: false,
          onOpen() {},
          onReport: () => reports++,
        }),
      );
    });
    const menu = root.root.findByType('MenuView');
    assert.equal(menu.props.shouldOpenOnLongPress, true);
    await act(async () => menu.props.onPressAction({ nativeEvent: { event: 'report' } }));
    assert.equal(reports, 1);
    await act(async () => root.unmount());
  }
});
