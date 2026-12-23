import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { givenName, mentionPeople, messageMentionPeople, opensWithPerson, remarkPersonMentions, splitPersonMentions, type MentionPerson } from './personMentions.js';
import { remarkTaskReferences } from './taskReferences.js';

const arjun: MentionPerson = { id: '01a2a3c7-0000-7000-8000-000000000001', name: 'Arjun Mehta', handle: 'arjun', avatarUrl: 'https://avatars.githubusercontent.com/u/1' };
const lower: MentionPerson = { id: '01a2a3c7-0000-7000-8000-000000000002', name: 'priya rao', handle: null, avatarUrl: null };
const single: MentionPerson = { id: '01a2a3c7-0000-7000-8000-000000000003', name: 'Madonna', handle: 'madonna', avatarUrl: null };

const names = (text: string, people: MentionPerson[] = [arjun, lower, single]) =>
  splitPersonMentions(text, people).filter(segment => segment.person).map(segment => `${segment.given}|${segment.rest ?? ''}`);

test('first names come from the saved display name', () => {
  assert.equal(givenName('Arjun Mehta'), 'Arjun');
  assert.equal(givenName('  priya   rao '), 'priya');
  assert.equal(givenName('Madonna'), 'Madonna');
  assert.equal(givenName(''), '');
});

test('participants are deduplicated and shared first names are ambiguous', () => {
  assert.deepEqual(mentionPeople([arjun, null, undefined, { ...arjun, name: 'Changed' }]).map(person => person.name), ['Arjun Mehta']);
  const other = { ...lower, id: '01a2a3c7-0000-7000-8000-000000000009', name: 'ARJUN Kapoor' };
  assert.deepEqual(mentionPeople([arjun, other, single]).map(person => person.name), ['Madonna']);
  assert.deepEqual(mentionPeople([{ ...single, name: 'X' }]), []);
});

test('first names are found as standalone words', () => {
  assert.deepEqual(names('Arjun asked me. I agree with Arjun’s idea and Arjun\'s note (Arjun).'), ['Arjun|', 'Arjun|', 'Arjun|', 'Arjun|']);
  assert.deepEqual(names('Arjun Mehta asked, then arjun mehta did nothing.'), ['Arjun| Mehta']);
  assert.deepEqual(names('ARJUN said and Priya agreed with priya.'), ['ARJUN|', 'Priya|', 'priya|']);
  assert.deepEqual(names('Madonna wrote it.'), ['Madonna|']);
  const text = 'Hi Arjun Mehta, Arjun.';
  assert.equal(splitPersonMentions(text, [arjun]).map(segment => segment.text).join(''), text);
});

test('names inside other words, handles, paths and addresses stay plain', () => {
  for (const text of [
    'arjun', 'Arjuna', 'Arjun2', 'Arjun_x', 'Arjun-bot', 'BigArjun', '@Arjun', 'arjun@example.com', 'Arjun@example.com',
    'docs/Arjun', 'Arjun/notes', 'Arjun.md', 'v.Arjun', 'C:\\Arjun',
  ]) assert.deepEqual(names(text, [arjun]), [], text);
  assert.deepEqual(names('Ends with Arjun.', [arjun]), ['Arjun|']);
});

test('an opening mention identifies the header person only when it comes first', () => {
  assert.equal(opensWithPerson('  Arjun asked me to check.', [arjun], arjun.id), true);
  assert.equal(opensWithPerson('I agree with Arjun.', [arjun], arjun.id), false);
  assert.equal(opensWithPerson('**Arjun** asked.', [arjun], arjun.id), false);
  assert.equal(opensWithPerson('Arjun asked.', [], arjun.id), false);
  assert.equal(opensWithPerson('Arjun asked.', [arjun], single.id), false);
});

test('a different explicit surname is someone else', () => {
  const kumar = { ...arjun, id: '01a2a3c7-0000-7000-8000-000000000005', name: 'Arjun Kumar Mehta' };
  assert.deepEqual(names('Arjun Patel asked, then Arjun replied.', [arjun]), ['Arjun|']);
  assert.equal(splitPersonMentions('Arjun Patel asked.', [arjun]).map(segment => segment.text).join(''), 'Arjun Patel asked.');
  assert.deepEqual(names('Arjun Mehta and Arjun’s note. Arjun. Arjun, Arjun I think so, Arjun M. agreed.', [arjun]),
    ['Arjun| Mehta', 'Arjun|', 'Arjun|', 'Arjun|', 'Arjun|', 'Arjun|']);
  assert.deepEqual(names('Arjun Kumar asked; Arjun Kumar Mehta agreed; Arjun Kumar Patel did not.', [kumar]),
    ['Arjun| Kumar', 'Arjun| Kumar Mehta']);
  // A saved one-word name cannot tell a surname apart from the next word.
  assert.deepEqual(names('Madonna Ciccone wrote it.', [single]), ['Madonna|']);
  // Only a capitalised word on the same line reads as a surname.
  assert.deepEqual(names('Arjun\nPatel and Arjun patches it.', [arjun]), ['Arjun|', 'Arjun|']);
});

const render = (text: string, people: MentionPerson[] = [arjun, lower]) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, remarkTaskReferences, [remarkPersonMentions, people]] }, text));

test('Markdown marks only the first mention of each person', () => {
  assert.equal(render('Arjun asked. I agree with Arjun, and priya too. Priya agreed.'),
    `<p><span class="person-mention-slot" data-person-id="${arjun.id}" data-first="true">Arjun</span> asked. I agree with `
    + `<span class="person-mention-slot" data-person-id="${arjun.id}">Arjun</span>, and `
    + `<span class="person-mention-slot" data-person-id="${lower.id}" data-first="true">priya</span> too. `
    + `<span class="person-mention-slot" data-person-id="${lower.id}">Priya</span> agreed.</p>`);
  assert.equal(render('**Arjun Mehta** owns LUCI-12.'),
    `<p><strong><span class="person-mention-slot" data-person-id="${arjun.id}" data-first="true">Arjun<span class="person-mention-rest" aria-hidden="true"> Mehta</span></span></strong>`
    + ' owns <span class="task-reference">LUCI-12</span>.</p>');
});

test('links, code and unrelated prose keep their literal text', () => {
  assert.equal(render('[Arjun](https://example.com) wrote `Arjun` in\n\n```\nArjun\n```'),
    '<p><a href="https://example.com">Arjun</a> wrote <code>Arjun</code> in</p>\n<pre><code>Arjun\n</code></pre>');
  assert.equal(render('Nobody named here.'), '<p>Nobody named here.</p>');
  assert.equal(render('Arjun asked.', []), '<p>Arjun asked.</p>');
  // A link before the prose does not use up the first mention.
  assert.match(render('[Arjun](https://example.com) and Arjun.'), /<\/a> and <span class="person-mention-slot" data-person-id="[^"]+" data-first="true">Arjun<\/span>/);
});

test('only trusted participants of the message are candidates', () => {
  const approver = { ...single, id: '01a2a3c7-0000-7000-8000-000000000004', name: 'Kavya Iyer' };
  assert.deepEqual(messageMentionPeople({ agentHandoff: { owner: arjun, approvedBy: approver } }, single).map(person => person.name), ['Arjun Mehta', 'Kavya Iyer']);
  assert.deepEqual(messageMentionPeople({ agentHandoff: {} }, single), []);
  assert.deepEqual(messageMentionPeople({ agentReport: { label: 'Orchestrator · Reply received', body: '' } }, arjun).map(person => person.name), ['Arjun Mehta']);
  assert.deepEqual(messageMentionPeople({ agentReport: { label: '', body: '' } }, undefined), []);
  assert.deepEqual(messageMentionPeople({}, arjun), []);
});
