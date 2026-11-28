import test from 'node:test';
import assert from 'node:assert/strict';
import { RepositoryPendingCountSchema } from './repositoryRequests.js';
import { RequestImagesSchema } from './requestImages.js';

test('pending counts accept older APIs and preserve repository counts from newer APIs', () => {
  assert.deepEqual(RepositoryPendingCountSchema.parse({ pending: 2 }), { pending: 2 });
  const counts = { pending: 2, repositories: [{ repoId: 'opencore/lucidity', pending: 2 }] };
  assert.deepEqual(RepositoryPendingCountSchema.parse(counts), counts);
  assert.equal(RepositoryPendingCountSchema.safeParse({ pending: 2, repositories: [{ repoId: 'repo', pending: -1 }] }).success, false);
});

test('request images restrict content type, count, encoding and total bytes', () => {
  const image = { mediaType: 'image/png', dataBase64: 'YWJj', caption: 'Settings' };
  assert.equal(RequestImagesSchema.safeParse([image]).success, true);
  assert.equal(RequestImagesSchema.safeParse(Array(6).fill(image)).success, false);
  assert.equal(RequestImagesSchema.safeParse([{ ...image, mediaType: 'image/svg+xml' }]).success, false);
  assert.equal(RequestImagesSchema.safeParse([{ ...image, dataBase64: 'not base64' }]).success, false);
  assert.equal(RequestImagesSchema.safeParse([{ ...image, path: '/private/image.png' }]).success, false);
  assert.equal(RequestImagesSchema.safeParse(Array(2).fill({ ...image, dataBase64: 'YWJj'.repeat(1_000_001) })).success, false);
});
