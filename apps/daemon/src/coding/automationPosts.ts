/**
 * Automation results shown in a Code conversation. They use the shape of a linked agent reply,
 * which released apps already render apart from the person's messages.
 */
import { uuidv7 } from 'uuidv7';
import type { WorkspaceSnapshot } from '@lucidity/shared';
import type { RuntimeStore } from '../runtimeStore.js';

interface Post {
  id: string;
  runId: string;
  revision: string;
  anchor?: string;
  text: string;
  at: number;
}
const KEPT = 50;
const bucket = (conversation: string) => `automation-posts:${conversation}`;

export function saveAutomationPost(
  store: RuntimeStore,
  conversation: string,
  revision: string,
  post: { runId: string; name: string; text: string },
) {
  store.transaction(() => {
    if (store.get(bucket(conversation), post.runId)) return;
    store.set(bucket(conversation), post.runId, {
      id: uuidv7(),
      runId: post.runId,
      revision,
      anchor: store.lastCommand(conversation),
      // The first paragraph is the label apps put above the result.
      text: `Automation · ${post.name.replace(/\s+/g, ' ')}\n\n${post.text.slice(0, 12_000)}`,
      at: Date.now(),
    } satisfies Post);
    const posts = store.list<Post>(bucket(conversation)).sort((a, b) => a.id.localeCompare(b.id));
    for (const old of posts.slice(0, -KEPT)) store.delete(bucket(conversation), old.runId);
  });
}

export function automationPosts(
  store: RuntimeStore,
  conversation: string,
  revision: string,
  anchors: ReadonlySet<string>,
  older: boolean,
): NonNullable<WorkspaceSnapshot['runs']> {
  return store.list<Post>(bucket(conversation))
    .filter((post) => post.revision === revision && (post.anchor ? anchors.has(post.anchor) : !older))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((post) => ({
      requestId: post.id,
      prompt: '',
      terminated: true,
      frames: [{ type: 'done', seq: 1, text: post.text, at: post.at }],
      linkedCompletion: { handoffId: post.runId },
    }));
}
