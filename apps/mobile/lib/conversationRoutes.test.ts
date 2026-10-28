import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { getRoutes } from 'expo-router/build/getRoutes';
import { getReactNavigationConfig } from 'expo-router/build/getReactNavigationConfig';
import type { RouteNode } from 'expo-router/build/Route';

// Discover the real route files without mounting authenticated screens. Layout settings are
// still read from source, so this checks the router's hierarchy and deep-link configuration.
const app = new URL('../app/', import.meta.url);
const files = readdirSync(app, { recursive: true })
  .filter(
    (file): file is string =>
      typeof file === 'string' && /\.[jt]sx?$/.test(file),
  )
  .map((file) => `./${file}`);
const context = Object.assign(
  (file: string) => {
    const source = readFileSync(new URL(file, app), 'utf8');
    const settings = source.match(
      /export const unstable_settings\s*=\s*(\{[\s\S]*?\});/,
    );
    return {
      default: () => null,
      unstable_settings: settings
        ? runInNewContext(`(${settings[1]})`)
        : undefined,
    };
  },
  {
    keys: () => files,
    resolve: (file: string) => file,
    id: 'conversation-routes',
  },
);

function child(node: RouteNode, route: string): RouteNode {
  const found = node.children.find((item) => item.route === route);
  assert.ok(found, `Missing ${route} in ${node.contextKey}`);
  return found;
}

for (const platform of ['ios', 'android']) {
  test(`${platform}: conversation links live inside Messages with a list to go back to`, () => {
    const root = getRoutes(context, {
      platform,
      ignoreEntryPoints: true,
      skipGenerated: true,
    });
    assert.ok(root);
    assert.equal(
      root.children.some((route) => route.route === 'chat/[id]'),
      false,
    );
    const messages = child(child(root, '(tabs)'), '(chat)');
    assert.equal(messages.initialRouteName, 'chat');
    assert.ok(child(messages, 'chat'));
    assert.equal(child(messages, 'chat/[id]').dynamic?.[0]?.name, 'id');

    const config = getReactNavigationConfig(root, true);
    const tabs = config.screens['(tabs)'];
    assert.equal(typeof tabs, 'object');
    if (typeof tabs === 'string') return;
    const chat = tabs.screens['(chat)'];
    assert.equal(typeof chat, 'object');
    if (typeof chat === 'string') return;
    const thread = chat.screens['chat/[id]'];
    assert.equal(typeof thread === 'string' ? thread : thread.path, 'chat/:id');
    assert.equal(chat.initialRouteName, 'chat');
  });
}
