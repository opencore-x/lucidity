import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const native = (name: string) => {
  const Component = (props: any) =>
    React.createElement(name, props, props.footer, props.children);
  Component.displayName = name;
  return Component;
};

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

async function render(
  project: { visibility: string; organizationId?: string },
  members: { userId: string; name: string; access: string }[] | undefined,
) {
  const changes: string[] = [];
  const copied: string[] = [];
  const ui = Object.fromEntries(
    ['Section', 'Picker', 'HStack', 'VStack', 'Spacer', 'Text', 'Image'].map((name) => [
      name,
      native(name),
    ]),
  );
  const mutation = { mutate: () => {} };
  const mocks: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsx,
    '@expo/ui/swift-ui': ui,
    '@/lib/ui/modifiers': new Proxy(
      {
        tag: (value: string) => ({ tag: value }),
        onTapGesture: (onTap: () => void) => ({ onTap }),
        shapes: { rectangle: () => ({}), circle: () => ({}) },
      },
      { get: (known: any, name) => known[name] ?? (() => ({})) },
    ),
    'react-native': { Alert: { alert: () => {} } },
    'expo-clipboard': { setStringAsync: async (url: string) => copied.push(url) },
    '@/components/native/EditableField': { EditableField: () => null },
    '@/components/native/Monogram': { Monogram: () => null },
    '@/hooks/useProjectMembers': {
      useProjectMembers: () => ({ data: members }),
      useInviteMember: () => mutation,
      useUpdateMemberAccess: () => mutation,
      useRemoveMember: () => mutation,
      useSetProjectVisibility: () => ({ mutate: (v: string) => changes.push(v) }),
    },
  };
  const output = ts.transpileModule(
    readFileSync(new URL('../components/ProjectSheet/ProjectShareSection.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } },
  ).outputText;
  const exports: any = {};
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in mocks, `Unexpected dependency: ${name}`);
      return mocks[name];
    },
  });
  let tree: ReactTestRenderer;
  await act(async () => {
    tree = create(<exports.ProjectShareSection project={{ id: 'p', ...project }} />);
  });
  const picker = tree!.root.findAllByType('Picker' as any)[0]!;
  return {
    picker,
    changes,
    copied,
    tree: tree!,
    options: picker.findAllByType('Text' as any).map(textOf),
    text: tree!.root.findAllByType('Text' as any).map(textOf).join('\n'),
  };
}

const bob = { userId: 'bob', name: 'Bob', access: 'view' };

test('visibility is a private or public choice', async () => {
  const view = await render({ visibility: 'private' }, []);
  assert.deepEqual(view.options, ['Private', 'Public']);
  await act(async () => view.picker.props.onSelectionChange('public'));
  assert.deepEqual(view.changes, ['public']);
});

test('a project already saved as shared reads as private', async () => {
  const view = await render({ visibility: 'shared' }, [bob]);
  assert.equal(view.picker.props.selection, 'private');
  assert.match(view.text, /Only you and the people listed under People can see this project\./);
});

test('"only you" is claimed only once the member list is known to be empty', async () => {
  assert.match((await render({ visibility: 'private' }, [])).text, /Only you can see this project\./);
  for (const members of [[bob], undefined]) {
    const view = await render({ visibility: 'private' }, members);
    assert.doesNotMatch(view.text, /Only you can see/);
    assert.match(view.text, /Only you and the people listed under People/);
  }
});

test('organization copy accounts for guests and invited people', async () => {
  const view = await render({ visibility: 'private', organizationId: 'org' }, []);
  assert.match(view.text, /Organization members \(not guests\) and anyone listed under People/);
  assert.match(view.text, /For guests and people outside the organization\./);
  assert.doesNotMatch(view.text, /Everyone in(side)? (the|it)/);
});

test('public copy says anyone with the link', async () => {
  const view = await render({ visibility: 'public', organizationId: 'org' }, [bob]);
  assert.equal(view.picker.props.selection, 'public');
  assert.match(view.text, /Anyone with the link can view this project\./);
});

test('the copied public link is on lucidity.build', async () => {
  const view = await render({ visibility: 'public' }, []);
  const row = view.tree.root
    .findAllByType('HStack' as any)
    .find((node) => textOf(node).includes('Copy public link'))!;
  await act(async () => row.props.modifiers.find((m: any) => m.onTap).onTap());
  assert.deepEqual(view.copied, ['https://lucidity.build/p/p']);
});
