import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { learnReferences, representativeReferences } from './learning.js';
import { readPinterest, type PinterestReferences } from './pinterest.js';

const source = (index: number) => `https://www.pinterest.com/pin/${index}/`;
export const observation = (url: string) => ({
  source: url,
  summary: 'Layered glass over saturated colour',
  materials: ['translucency', 'gradient'],
  colours: ['violet and cyan'],
  typography: 'Large metric',
  composition: 'One focal display',
  dataAndControls: ['segmented progress'],
  transferableIdeas: ['Depth supports the metric'],
});
const references = (count: number): PinterestReferences => ({
  pins: Array.from({ length: count }, (_, i) => ({
    title: `Pin ${i}`,
    link: source(i + 1),
    image: `https://i.pinimg.com/${i}.png`,
  })),
  images: [],
  visualReferences: Array.from({ length: count }, (_, i) => ({
    source: source(i + 1),
    title: `Pin ${i}`,
    hash: `hash-${i}`,
    image: { mediaType: 'image/png', dataBase64: `image-${i}` },
  })),
});

test('studies every available image, persists observations, and relearns only changed content', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-learning-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const refs = references(14);
  let studied = 0,
    batches = 0;
  const options = {
    directory,
    jobId: 'designer',
    board: 'https://www.pinterest.com/me/cards/',
    references: refs,
    signal: new AbortController().signal,
    turn: async (prompt: string, images?: unknown[]) => {
      if (prompt.startsWith('VISUAL_REFERENCE_STUDY')) {
        batches++;
        studied += images!.length;
        assert.ok(images!.length <= 6);
        const sources = JSON.parse(prompt.split('Source order: ')[1]!);
        return JSON.stringify({
          observations: sources.map((ref: { source: string }) =>
            observation(ref.source),
          ),
        });
      }
      return JSON.stringify({
        families: [
          {
            name: 'Material depth',
            description: 'Glass and saturated layers',
            confidence: 'high',
            sources: refs.visualReferences!.map((ref) => ref.source),
          },
        ],
      });
    },
  };
  const first = await learnReferences(options);
  assert.equal(first.studied, 14);
  assert.equal(first.reused, 0);
  assert.equal(first.coverage, 'recent-public-sample');
  assert.equal(batches, 3);
  const second = await learnReferences(options);
  assert.equal(second.reused, 14);
  assert.equal(studied, 14);
  refs.visualReferences![8]!.hash = 'changed';
  await learnReferences(options);
  assert.equal(studied, 15);
  assert.equal(
    representativeReferences(first, refs.visualReferences!).length,
    6,
  );
  await learnReferences({
    ...options,
    board: 'https://www.pinterest.com/me/other/',
  });
  assert.equal(studied, 29, 'memory does not cross boards');
});

test('does not cache invented evidence and does not save an aborted batch', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-learning-evidence-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const refs = references(1);
  const controller = new AbortController();
  const base = {
    directory,
    jobId: 'job',
    board: 'https://www.pinterest.com/me/cards/',
    references: refs,
    signal: controller.signal,
  };
  await assert.rejects(
    learnReferences({
      ...base,
      turn: async () =>
        JSON.stringify({ observations: [observation(source(999))] }),
    }),
    /every supplied reference/,
  );
  await assert.rejects(
    learnReferences({
      ...base,
      turn: async () => {
        controller.abort();
        return JSON.stringify({ observations: [observation(source(1))] });
      },
    }),
  );
  let studies = 0;
  await learnReferences({
    ...base,
    signal: new AbortController().signal,
    turn: async (prompt) => {
      if (prompt.startsWith('VISUAL_REFERENCE_STUDY')) {
        studies++;
        return JSON.stringify({ observations: [observation(source(1))] });
      }
      return JSON.stringify({
        families: [
          {
            name: 'Glass',
            description: 'Layered',
            confidence: 'medium',
            sources: [source(1)],
          },
        ],
      });
    },
  });
  assert.equal(studies, 1);
  await assert.rejects(
    learnReferences({
      ...base,
      signal: new AbortController().signal,
      turn: async () =>
        JSON.stringify({
          families: [
            {
              name: 'Imagined',
              description: 'Unseen source',
              confidence: 'high',
              sources: [source(999)],
            },
          ],
        }),
    }),
    /unstudied reference/,
  );
});

test('Pinterest collector reaches later feed images while rejecting arbitrary image hosts', async () => {
  const refs = references(10);
  refs.pins[1]!.image = 'https://localhost/private.png';
  const xml =
    '<rss>' +
    refs.pins
      .map(
        (pin) =>
          `<item><title>${pin.title}</title><link>${pin.link}</link><description><![CDATA[<img src="${pin.image}">]]></description></item>`,
      )
      .join('') +
    '</rss>';
  const fetched: string[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const value = String(url);
    fetched.push(value);
    assert.equal(init?.redirect, 'error');
    return value.endsWith('.rss')
      ? new Response(xml)
      : new Response('test image', {
          headers: { 'content-type': 'image/png' },
        });
  }) as typeof fetch;
  const result = await readPinterest(
    'https://www.pinterest.com/me/cards/',
    new AbortController().signal,
    request,
  );
  assert.equal(result.visualReferences!.length, 9);
  assert.equal(result.visualReferences!.at(-1)!.source, source(10));
  assert.ok(fetched.includes('https://i.pinimg.com/9.png'));
  assert.ok(!fetched.some((url) => url.includes('localhost')));
  assert.equal(result.visualReferences![0]!.hash.length, 64);
});

test('automatically repairs a grouping overflow without repeating image analysis', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-learning-repair-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let studies = 0,
    groupings = 0;
  const family = {
    name: 'Glass',
    description: 'Layered material',
    confidence: 'medium',
    sources: [source(1)],
  };
  const result = await learnReferences({
    directory,
    jobId: 'repair',
    board: 'https://www.pinterest.com/me/cards/',
    references: references(1),
    signal: new AbortController().signal,
    turn: async (prompt) => {
      if (prompt.startsWith('VISUAL_REFERENCE_STUDY')) {
        studies++;
        return JSON.stringify({ observations: [observation(source(1))] });
      }
      groupings++;
      return JSON.stringify({
        families: groupings === 1 ? Array(9).fill(family) : [family],
      });
    },
  });
  assert.equal(studies, 1);
  assert.equal(groupings, 2);
  assert.equal(result.families.length, 1);
});
