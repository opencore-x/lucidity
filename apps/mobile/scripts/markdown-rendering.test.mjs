import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { areas, content, details, table } from './markdown-preview/fixture.ts';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('tsx/package.json'))('esbuild');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Keep the real Markdown parser and both production renderers; replace only native
// view/module boundaries so these regressions can run without a simulator.
const stubs = {
  'react-native': `export const Text='Text', View='View', ScrollView='ScrollView', Platform=globalThis.fixturePlatform;
    export const useWindowDimensions=()=>({fontScale:globalThis.fixtureFontScale});
    export const StyleSheet={create:s=>s,hairlineWidth:1}, Linking={openURL:async()=>{}};`,
  'expo': `export const requireOptionalNativeModule = name => {
      if (name !== 'ComposerKeyboard') throw Error('Unexpected native module');
      return globalThis.fixtureKeyboard;
    };
    export const requireNativeView = (module, view) => {
      if (module !== 'ComposerKeyboard' || view !== 'CodeSelectableTextView' ||
          globalThis.fixturePlatform.OS !== 'ios' || globalThis.fixturePlatform.isPad ||
          globalThis.fixtureKeyboard?.supportsCodeTextSelection !== true) {
        throw Error('A native view was requested on an unsupported binary');
      }
      return 'SelectableText';
    };`,
  '@expo/ui/swift-ui': `export const Text='Text', VStack='VStack', HStack='HStack', Divider='Divider', ScrollView='ScrollView',
    Button='Button', RNHostView='RNHostView';
    export const Overlay=Object.assign(({children})=>children,{Content:'OverlayContent'});`,
  '@expo/ui/swift-ui/modifiers': `export const font=value=>({name:'systemFont',value});`,
  '@/lib/ui/modifiers': ['font', 'foregroundStyle', 'background', 'cornerRadius', 'padding', 'frame', 'fixedSize', 'multilineTextAlignment',
    'strokeBorder', 'accessibilityHidden', 'accessibilityValue', 'buttonStyle', 'disabled', 'contentShape', 'lineLimit', 'onGeometryChange', 'opacity', 'hidden']
    .map(name => `export const ${name}=value=>({name:'${name}',value});`).join('\n') + '\nexport const shapes={rectangle:()=>null};',
  'expo-router': `export const useRouter=()=>({push(){}});`,
  'lucide-react-native': `export const Bot='Bot';`,
  './Monogram': `export const Monogram='Monogram';`,
  '@/hooks/useMessageTime': `export const useMessageTime=()=>0x019000000000 + 120000;`,
  '@/hooks/useColorScheme': `export const useColorScheme=()=>({colorScheme:'dark'});`,
  'expo-constants': `export default {expoConfig:{scheme:'lucidity'}};`,
  '@/lib/recallSources': `export const recallMarkdown=content=>content;`,
  '@/lib/theme': `export const COLORS={dark:{foreground:'#eee',mutedForeground:'#aaa'},light:{foreground:'#111',mutedForeground:'#666'}};`,
  '@/lib/androidTheme': `export const ANDROID_ACCENT={dark:'#fff',light:'#000'};`,
};
for (const [pkg, prefix] of [['inter', 'Inter'], ['montserrat', 'Montserrat'], ['dm-sans', 'DMSans']]) {
  const weights = ['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'];
  if (pkg === 'dm-sans') weights.push('400Regular_Italic', '600SemiBold_Italic', '700Bold_Italic');
  stubs[`@expo-google-fonts/${pkg}`] = weights.map(weight => `export const ${prefix}_${weight}=0;`).join('\n');
}
async function renderer(platform, { isPad = false, keyboard = { supportsCodeTextSelection: true }, fontScale = 1 } = {}) {
  const file = `../components/native/MarkdownView${platform === 'android' ? '.android' : ''}.tsx`;
  const result = await build({
    stdin: { contents: `export { MarkdownView } from '${file}';
      export { shouldSelectCodeText } from '../components/native/CodeSelectableText';
      ${platform === 'ios' ? `export { CodeSelectionContext, CodeSelectableText } from '../components/native/CodeSelectableText';
        export { CodeAgentCard } from '../components/native/CodeAgentCard';` : ''}`,
      resolveDir: fileURLToPath(new URL('.', import.meta.url)) },
    bundle: true, write: false,
    platform: 'node', format: 'cjs', external: ['react', 'react/jsx-runtime'],
    plugins: [{ name: 'native-test-boundaries', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => path in stubs ? { path, namespace: 'stub' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path], loader: 'js' }));
    } }],
  });
  const module = { exports: {} };
  runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require, console, URL,
    fixturePlatform: { OS: platform, isPad }, fixtureKeyboard: keyboard, fixtureFontScale: fontScale });
  return module.exports;
}
function text(node) {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(text).join(' ');
  return node?.children?.map(text).join(' ') ?? '';
}
function agentBubbles(root) {
  return root.root.findAllByType('VStack').filter(node => node.props.modifiers?.some(modifier => modifier.name === 'strokeBorder'));
}
test('native text selection is scoped to supported writable iPhone Code chats', async () => {
  const iPhone = await renderer('ios');
  assert.equal(iPhone.shouldSelectCodeText('code', false), true);
  assert.equal(iPhone.shouldSelectCodeText('code', true), false);
  assert.equal(iPhone.shouldSelectCodeText('ask', false), false);
  assert.equal(iPhone.shouldSelectCodeText(undefined, false), false);
  for (const [platform, configuration] of [
    ['ios', { keyboard: null }],
    ['ios', { keyboard: {} }],
    ['ios', { isPad: true }],
    ['android', {}],
  ]) {
    const { shouldSelectCodeText } = await renderer(platform, configuration);
    assert.equal(shouldSelectCodeText('code', false), false);
  }
});
test('iPhone user bubbles cap the selectable text width at its measured ideal size', async t => {
  const { CodeSelectionContext, CodeSelectableText } = await renderer('ios');
  const replies = [];
  const row = text => React.createElement(CodeSelectionContext.Provider, { value: { onReply: value => replies.push(value) } },
    React.createElement(CodeSelectableText, { text, color: '#eee', fitUserMessageWidth: true }));
  let root;
  await act(() => { root = create(row('which controls?')); });
  t.after(() => act(() => root.unmount()));
  const native = root.root.findByType('SelectableText');
  const probe = () => root.root.findByType('Text');
  const widthCap = () => root.root.findByType('VStack').props.modifiers.find(modifier => modifier.name === 'frame').value;
  const measure = width => act(() => probe().props.modifiers.find(modifier => modifier.name === 'onGeometryChange').value({ width }));
  assert.equal(probe().props.children, 'which controls?');
  assert.deepEqual(Array.from(probe().props.modifiers, modifier => modifier.name), ['systemFont', 'fixedSize', 'hidden', 'accessibilityHidden', 'onGeometryChange']);
  assert.equal(probe().props.modifiers[0].value.size, 16);
  assert.equal(native.props.fontNames, undefined, 'older selectable binaries receive only their original props');
  assert.equal(native.props.fitUserMessageWidth, undefined);
  assert.equal(widthCap().maxWidth, undefined);
  await measure(113.4);
  assert.equal(widthCap().maxWidth, 114);
  assert.equal(widthCap().width, undefined, 'a width cap lets the parent constrain a long message');
  assert.equal(widthCap().height, undefined, 'UIKit still lays out the selectable text height');
  assert.equal(root.root.findAllByType('Text').length, 0, 'the hidden measurement view is removed after measuring');
  assert.equal(root.root.findByType('SelectableText'), native, 'measuring does not replace the selectable view');
  await act(() => native.props.onSelectionReply({ nativeEvent: { text: 'controls' } }));
  assert.deepEqual(replies, ['controls']);

  const multiline = `👩🏽‍💻\n${'Keep wrapping long messages. '.repeat(30)}`;
  await act(() => root.update(row(multiline)));
  assert.equal(widthCap().maxWidth, undefined, 'a new value does not reuse an old message width');
  assert.equal(probe().props.children, multiline);
  await measure(1050);
  assert.equal(widthCap().maxWidth, 1050);
  assert.equal(widthCap().width, undefined);
  assert.equal(native.props.text, multiline);
});

test('the user bubble width probe uses the scalable body font at an enlarged text size', async t => {
  const { CodeSelectableText } = await renderer('ios', { fontScale: 1.35 });
  let root;
  await act(() => { root = create(React.createElement(CodeSelectableText, { text: '👋', color: '#eee', fitUserMessageWidth: true })); });
  t.after(() => act(() => root.unmount()));
  const text = root.root.findByType('Text');
  assert.equal(text.props.modifiers.find(modifier => modifier.name === 'systemFont').value.textStyle, 'body');
  assert.equal(root.root.findAllByType('SelectableText').length, 1);
});

test('the typography bridge gives UIKit the production faces and lets the visible user text measure itself', async t => {
  const { CodeSelectableText, CodeSelectionContext } = await renderer('ios', {
    keyboard: { supportsCodeTextSelection: true, supportsCodeTextSelectionTypography: true }, fontScale: 1.35,
  });
  let root;
  let reply;
  await act(() => { root = create(React.createElement(CodeSelectionContext.Provider, { value: { onReply: text => { reply = text; } } },
    React.createElement(CodeSelectableText, { text: 'which controls? 👋', color: '#eee', fitUserMessageWidth: true }))); });
  t.after(() => act(() => root.unmount()));
  const message = root.root.findByType('SelectableText');
  assert.deepEqual({ ...message.props.fontNames }, {
    regular: 'DMSans-Regular', semibold: 'DMSans-SemiBold', bold: 'DMSans-Bold',
    regularItalic: 'DMSans-Italic', semiboldItalic: 'DMSans-SemiBoldItalic', boldItalic: 'DMSans-BoldItalic',
  });
  assert.equal(message.props.fitUserMessageWidth, true);
  assert.equal(root.root.findAllByType('Text').length, 0);
  message.props.onSelectionReply({ nativeEvent: { text: 'controls?' } });
  assert.equal(reply, 'controls?');
});

test('iPhone agent report card shows its robot, outcome, time and formatted collapsed and expanded content', async t => {
  const { CodeAgentCard } = await renderer('ios');
  const first = '**Ready** for [PR #857](https://example.org/pull/857) at `abc123`.';
  const last = 'End of the worker report.';
  const body = [first, ...Array.from({ length: 10 }, (_, i) => `Check ${i + 1} passed.`), last].join('\n\n');
  let root;
  await act(() => { root = create(React.createElement(CodeAgentCard, { scheme: 'dark', selectable: true,
    message: { requestId: '01900000-0000-7000-8000-000000000007' },
    content: { body, label: 'Release review · Reply received' },
  })); });
  t.after(() => act(() => root.unmount()));
  assert.equal(root.root.findAllByType('Bot').length, 1);
  assert.equal(root.root.findAllByType('Text')[0].props.children, 'Release review · Reply received · 2 min ago');
  const [bubble] = agentBubbles(root);
  assert.equal(agentBubbles(root).length, 1);
  assert.deepEqual({ ...bubble.props.modifiers.find(modifier => modifier.name === 'padding').value }, { horizontal: 14, top: 12 });
  assert.equal(bubble.props.modifiers.find(modifier => modifier.name === 'background').value, '#C7A33E08');
  assert.equal(bubble.props.modifiers.find(modifier => modifier.name === 'strokeBorder').value.color, '#C7A33E80');
  assert.equal(bubble.findAllByType('Bot').length, 0);
  assert.equal(bubble.findAllByType('Text').some(node => node.props.children === 'Release review · Reply received · 2 min ago'), false);
  const preview = root.root.findAllByType('Text').find(node => node.props.markdownEnabled);
  assert.ok(preview.props.children.startsWith(first));
  assert.equal(preview.props.modifiers.find(modifier => modifier.name === 'lineLimit').value, 10);
  const disclosure = () => root.root.findByType('Button');
  const buttonLabel = disclosure().findByType('Text').props;
  assert.equal(buttonLabel.children, 'Read more');
  assert.deepEqual({ ...buttonLabel.modifiers.find(modifier => modifier.name === 'font').value }, { size: 15, weight: 'medium' });
  assert.equal(buttonLabel.modifiers.find(modifier => modifier.name === 'frame').value.minHeight, 44);
  assert.equal(bubble.findAllByType('VStack').some(node => node.props.modifiers?.some(modifier => modifier.name === 'padding' && modifier.value.bottom)), false);
  await act(() => disclosure().props.onPress());
  const selectable = root.root.findByType('SelectableText');
  assert.ok(selectable.props.text.startsWith(first) && selectable.props.text.endsWith(last));
  assert.equal(selectable.props.markdown, true);
  assert.equal(selectable.props.allowsReply, false, 'display-only reports do not acquire a reply target');
  assert.equal(disclosure().findByType('Text').props.children, 'Show less');
  await act(() => disclosure().props.onPress());
  assert.equal(root.root.findAllByType('SelectableText').length, 0);
});

test('short agent handoff keeps avatar and robot above the Markdown body on both native host versions', async t => {
  const message = { agentHandoff: { sender: 'Review', message: '**Check** `abc123`.',
    owner: { id: 'e38a3fff-6f45-499b-a583-0d211edc4650', handle: 'reviewer', name: 'Fixture owner', avatarUrl: null },
  } };
  const body = message.agentHandoff.message;
  for (const keyboard of [{ supportsCodeTextSelection: true }, {}]) {
    const { CodeAgentCard, shouldSelectCodeText } = await renderer('ios', { keyboard });
    const replies = [];
    const selectable = shouldSelectCodeText('code', false);
    let root;
    await act(() => { root = create(React.createElement(CodeAgentCard, { scheme: 'light', selectable, message,
      content: { body }, onSelectionReply: selection => replies.push(selection),
    })); });
    t.after(() => act(() => root.unmount()));
    const measurements = root.root.findAllByType('Text').filter(node => node.props.markdownEnabled);
    await act(() => measurements.forEach(node => node.props.modifiers.find(modifier => modifier.name === 'onGeometryChange').value({ height: 22 })));
    assert.deepEqual(root.root.findAllByType('Text').slice(0, 2).map(node => node.props.children), ['Fixture owner', 'Agent · Review']);
    assert.equal(root.root.findAllByType('Monogram').length, 1);
    assert.equal(root.root.findAllByType('Bot').length, 1);
    const [bubble] = agentBubbles(root);
    assert.equal(agentBubbles(root).length, 1);
    assert.equal(bubble.findAllByType('Monogram').length, 0);
    assert.equal(bubble.findAllByType('Bot').length, 0);
    assert.equal(bubble.findAllByType('Button').length, 0);
    assert.ok(bubble.findAllByType('VStack').some(node => node.props.modifiers?.some(modifier => modifier.name === 'padding' && modifier.value.bottom === 12)));
    if (selectable) {
      const native = root.root.findByType('SelectableText');
      assert.equal(native.props.allowsReply, true);
      await act(() => native.props.onSelectionReply({ nativeEvent: { text: 'Check' } }));
      assert.deepEqual(replies, ['Check']);
    } else {
      assert.equal(root.root.findAllByType('SelectableText').length, 0);
      assert.equal(root.root.findAllByType('Text').filter(node => node.props.markdownEnabled && node.props.children === body).length, 3);
    }
  }
});

test('metadata-only iPhone continuation shows attribution without an empty bubble', async t => {
  const { CodeAgentCard } = await renderer('ios');
  const label = 'Release review · Reply received';
  let root;
  await act(() => { root = create(React.createElement(CodeAgentCard, { scheme: 'dark', selectable: true,
    message: { requestId: '01900000-0000-7000-8000-000000000007' }, content: { body: '', label, labelPrefix: 'Linked continuation' },
  })); });
  t.after(() => act(() => root.unmount()));
  const [attribution, prefix] = root.root.findAllByType('Text');
  assert.equal(attribution.props.children[1], ` · ${label} · 2 min ago`);
  assert.equal(prefix.props.children, 'Linked continuation');
  assert.equal(prefix.props.modifiers.find(modifier => modifier.name === 'font').value.weight, 'semibold');
  assert.equal(root.root.findAllByType('Bot').length, 1);
  assert.equal(root.root.findAllByType('Monogram').length, 0);
  assert.equal(root.root.findAllByType('Button').length, 0);
  assert.equal(agentBubbles(root).length, 0);
});

for (const platform of ['ios', 'android']) {
  const { MarkdownView, CodeSelectionContext } = await renderer(platform, {
    keyboard: { supportsCodeTextSelection: true, supportsCodeTextSelectionTypography: true },
  });
  async function mount(t, value, dark = false) {
    let root;
    await act(() => { root = create(React.createElement(MarkdownView, { content: value, dark })); });
    t.after(() => act(() => root.unmount()));
    return root;
  }
  for (const dark of [false, true]) test(`${platform}: all eight table rows survive in ${dark ? 'dark' : 'light'} mode`, async t => {
    const root = await mount(t, content, dark);
    const visible = text(root.toJSON());
    for (const area of areas) assert.ok(visible.includes(area), `${area} disappeared`);
    assert.match(visible, /What to bring to desktop/);
    assert.match(visible, /creation, schedules, run controls, results and history/i);
    assert.match(visible, /Table rendering preview/);
    assert.match(visible, /End of table/);
    const scroll = root.root.findByType('ScrollView');
    assert.equal(platform === 'ios' ? scroll.props.axes : scroll.props.horizontal, platform === 'ios' ? 'horizontal' : true);
  });
  test(`${platform}: alignment, inline content and empty cells survive`, async t => {
    const root = await mount(t, details);
    const visible = text(root.toJSON());
    for (const value of ['Bold', 'Link', '123', platform === 'ios' ? 'left\\|right' : 'left|right', 'code']) {
      assert.ok(visible.includes(value), `${value} missing from ${visible}`);
    }
    const cells = root.root.findAll(node => node.type === 'InlineText' || (typeof node.type === 'function' && node.type.name === 'InlineText'));
    assert.equal(cells.length, 9, 'empty cells keep their place');
    assert.deepEqual(cells.slice(3, 6).map(cell => cell.props.alignment), ['left', 'center', 'right']);
    if (platform === 'ios') {
      // A leading frame overrides multiline alignment for single-line cells.
      for (const [index, alignment] of ['leading', 'center', 'trailing'].entries()) {
        const modifiers = cells[index].findByType('Text').props.modifiers;
        assert.equal(modifiers.find(modifier => modifier.name === 'frame').value.alignment, alignment);
      }
    }
  });
  test(`${platform}: nested tables render but fenced pipes stay code`, async t => {
    const root = await mount(t, `> ${table.replaceAll('\n', '\n> ')}\n\n\`\`\`\n${table}\n\`\`\``);
    assert.equal(root.root.findAllByType('ScrollView').length, 1);
    assert.match(text(root.toJSON()), /\|---\|---\|/);
    assert.match(text(root.toJSON()), /Automations/);
  });
  test(`${platform}: a streamed table retains the completed last row and following prose`, async t => {
    const root = await mount(t, content.slice(0, content.indexOf('| **Automations**')));
    await act(() => root.update(React.createElement(MarkdownView, { content, dark: false })));
    const visible = text(root.toJSON());
    assert.equal(visible.match(/Automations/g)?.length, 1);
    assert.match(visible, /End of table/);
  });
  if (CodeSelectionContext) test('iPhone Code shares a selection across adjacent prose paragraphs', async t => {
    const markdown = '**Retry** the [build](https://example.test).\nCheck the status.\n\nThen confirm.\n\n```sh\ngit status\n```\n\nContinue after the code.';
    const ordinary = await mount(t, markdown);
    assert.equal(ordinary.root.findAllByType('SelectableText').length, 0);
    let selected;
    let root;
    await act(() => { root = create(React.createElement(CodeSelectionContext.Provider,
      { value: { onReply: text => { selected = text; } } }, React.createElement(MarkdownView, { content: markdown, dark: false }))); });
    t.after(() => act(() => root.unmount()));
    const [prose, code, after] = root.root.findAllByType('SelectableText');
    assert.equal(prose.props.markdown, true);
    assert.equal(prose.props.fontNames.regular, 'DMSans-Regular');
    assert.equal(prose.props.fitUserMessageWidth, false);
    assert.equal(prose.props.text, '**Retry** the [build](https://example.test). Check the status.\n\nThen confirm.');
    assert.equal(code.props.monospaced, true);
    assert.equal(code.props.text, 'git status');
    assert.equal(after.props.text, 'Continue after the code.');
    prose.props.onSelectionReply({ nativeEvent: { text: 'Check the status.\n\nThen confirm.' } });
    assert.equal(selected, 'Check the status.\n\nThen confirm.');
  });
}
