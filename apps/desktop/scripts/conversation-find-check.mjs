import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export function findRuns(earlier) {
  if (earlier) return [{
    requestId: '01800000-0000-7000-8000-000000000001',
    prompt: 'The earliest page contains Trail marker.',
    terminated: true, frames: [{ seq: 1, type: 'done', text: 'Older page loaded.' }],
  }];
  return Array.from({ length: 240 }, (_, i) => {
    const requestId = `01910000-0000-7000-8000-${String(i).padStart(12, '0')}`;
    return {
      requestId, terminated: true,
      prompt: i === 5 ? Array.from({ length: 30 }, (_, line) => `Review the checklist at step ${line}.`).join('\n\n') + '\n\nHidden-tail evidence.'
        : `Review item ${i + 1} for the synthetic workspace.`,
      frames: [{ seq: 1, type: 'done', text: i === 12 || i === 205
        ? 'The **Trail** marker shows where to resume. Literal [brackets] can also be found.'
        : `Reviewed item ${i + 1}. The settings and expected results agree.` }],
    };
  });
}

export async function checkConversationFind({ call, evaluate, until, output, workbench, replaceDraft, historyReads, startStream }) {
  const input = "document.querySelector('.conversation-find input')";
  const count = "document.querySelector('.conversation-find-count')?.textContent";
  const hit = "[...CSS.highlights.get('lucidity-find-current') ?? []][0]";
  const visible = `(() => {
    const range = ${hit}; if (!range) return false;
    const match = range.getClientRects()[0];
    const viewport = document.querySelector('.messages').getBoundingClientRect();
    const dock = document.querySelector('.chat-dock').getBoundingClientRect();
    const panel = document.querySelector('.conversation-find').getBoundingClientRect();
    return !!match?.width && match.top >= viewport.top && match.bottom <= dock.top + 1 &&
      (match.bottom <= panel.top || match.top >= panel.bottom - 1 || match.right <= panel.left || match.left >= panel.right);
  })()`;
  const mac = await evaluate("navigator.platform.includes('Mac')");
  const primary = mac ? 4 : 2;
  const press = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    const fields = { key, windowsVirtualKeyCode, modifiers };
    await call('Input.dispatchKeyEvent', { type: 'keyDown', ...fields });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', ...fields });
  };
  const open = async () => {
    await press('f', 70, primary);
    await until(() => evaluate(`document.activeElement === ${input}`));
  };
  const type = async value => {
    await evaluate(`${input}.focus(); ${input}.select()`);
    if (value) await call('Input.insertText', { text: value });
    else await press('Backspace', 8);
  };
  const expect = async value => until(() => evaluate(`${count} === ${JSON.stringify(value)}`));
  const screenshot = async name => {
    const capture = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, `desktop-find-${name}.png`), Buffer.from(capture.data, 'base64'));
  };
  await until(() => evaluate("document.querySelectorAll('.message').length >= 482"));
  const reads = historyReads();
  await replaceDraft('Draft stays selected');
  const draftFocus = "document.activeElement === document.querySelector('.composer-editor')";
  const bottom = "(() => {const view = document.querySelector('.messages'); return view.scrollHeight - view.scrollTop - view.clientHeight < 2;})()";
  const samples = [];
  for (const width of [1280, 620]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    await evaluate("document.querySelector('.composer-editor').focus(); getSelection().selectAllChildren(document.activeElement)");
    await evaluate("document.querySelector('.messages').scrollTop = 500");
    await until(() => evaluate("document.querySelector('.messages').style.overflowAnchor === 'auto'"));
    const initial = await evaluate("document.querySelector('.messages').scrollTop");
    await open();
    assert.equal(await evaluate("document.querySelector('.messages').scrollTop"), initial, 'opening alone leaves the viewport in place');
    await type('TRAIL marker');
    await expect('1 of 2');
    await until(() => evaluate(visible));
    assert.equal(await evaluate(`${hit}.toString()`), 'Trail marker');
    assert.equal(await evaluate("CSS.highlights.get('lucidity-find-match').size"), 2, 'matches cross inline Markdown elements');
    await press('Enter', 13); await expect('2 of 2');
    await press('Enter', 13); await expect('1 of 2');
    await press('Enter', 13, 8); await expect('2 of 2');
    await until(() => evaluate(visible));
    await evaluate("document.querySelector('[aria-label=\"Previous match\"]').click()");
    await expect('1 of 2');
    await open();
    assert.deepEqual(await evaluate(`[${input}.selectionStart, ${input}.selectionEnd]`), [0, 12]);
    assert.equal(await evaluate(`document.querySelector('.conversation-find').scrollWidth <= document.querySelector('.conversation-find').clientWidth`), true);
    await screenshot(width > 1000 ? 'wide' : 'compact');
    await type('Hidden-tail evidence');
    await until(() => evaluate(`${count} === '1 of 1' && ${hit}?.toString() === 'Hidden-tail evidence' && ${visible}`));
    await type('first-test-point');
    await until(() => evaluate(`${count} === '1 of 1' && ${visible}`));
    assert.equal(historyReads(), reads, 'typing never fetches history');

    for (const [query, expected] of [['absent fixture', 'No matches'], ['[brackets]', '1 of 2'], ['The settings', '1 of 238'],
      ['absent fixture', 'No matches'], ['[brackets]', '1 of 2'], ['The settings', '1 of 238']]) {
      await evaluate(`${input}.addEventListener('input', () => { window.findStarted = performance.now(); }, {capture:true, once:true}); window.findElapsed = undefined;
        window.findTiming = new MutationObserver(() => {
          if (${count} === ${JSON.stringify(expected)}) { window.findElapsed = performance.now() - window.findStarted; window.findTiming.disconnect(); }
        });
        window.findTiming.observe(document.querySelector('.conversation-find-count'), {childList:true, subtree:true, characterData:true});`);
      await type(query);
      await expect(expected);
      samples.push(await until(() => evaluate('window.findElapsed')));
    }
    await type('tr');
    await type('trail marker');
    await press('Enter', 13, 8);
    await expect('2 of 2');
    await press('Escape', 27);
    assert.equal(await evaluate(draftFocus), true, 'Escape restores the opener');
    assert.equal(await evaluate("document.querySelector('.composer-editor').dataset.draft"), 'Draft stays selected');
    assert.equal(await evaluate('getSelection().toString()'), 'Draft stays selected');
    assert.equal(await evaluate("CSS.highlights.has('lucidity-find-match')"), false);
  }
  await open(); await type('Trail marker'); await expect('1 of 2');
  await evaluate("[...document.querySelectorAll('.conversation-find button')].find(button => button.textContent === 'Load earlier').click()");
  await expect('2 of 3');
  assert.equal(historyReads(), reads + 1);
  assert.equal(await evaluate(`${input}.value`), 'Trail marker');
  assert.equal(await evaluate(`${hit}.toString()`), 'Trail marker');
  await press('Escape', 27);

  await evaluate("document.querySelector('[aria-label=\"Jump to latest\"]').click()");
  await until(() => evaluate(bottom));
  const stream = await startStream();
  stream('Streamtarget is visible in the live reply.');
  await until(() => evaluate(`document.querySelector('.message-streaming')?.textContent.includes('Streamtarget') && ${bottom}`));
  await open(); await type('streamtarget'); await expect('1 of 1');
  await type(''); await expect('');
  stream('\n\nNewlyappended status is also searchable.');
  await until(() => evaluate("document.querySelector('.message-streaming')?.textContent.includes('Newlyappended')"));
  await type('newlyappended');
  // Streaming can replace the text node before Find's scheduled rescan
  // restores its range. Read the count and the live range in one DOM snapshot.
  const streamedHit = await until(() => evaluate(`${count} === '1 of 1' && ${hit}?.toString()`));
  assert.equal(streamedHit, 'Newlyappended');
  await type('Trail marker'); await expect('1 of 3');
  const scrollTop = await evaluate("document.querySelector('.messages').scrollTop");
  stream('\n\n' + 'Later lines extend this response.\n\n'.repeat(12));
  await until(() => evaluate("(document.querySelector('.message-streaming')?.textContent.match(/Later lines/g) ?? []).length === 12"));
  assert.ok(Math.abs(await evaluate("document.querySelector('.messages').scrollTop") - scrollTop) < 2, 'stream growth keeps the selected history hit in view');
  await press('Escape', 27);
  await until(() => evaluate(bottom));
  stream('\n\nAfter closing Find, the viewport follows new text again.');
  await until(() => evaluate(`document.querySelector('.message-streaming').textContent.includes('follows new text') && ${bottom}`));

  await open(); await type('Trail marker'); await expect('1 of 3');
  const other = workbench.snapshot.workspaces.find(workspace => workspace.id !== workbench.snapshot.activeId);
  assert.ok(other, 'fixture has a separate workspace');
  await workbench.call('activate', { workspaceId: other.id });
  await until(() => evaluate(`!${input} && !CSS.highlights.has('lucidity-find-match')`));
  await open(); assert.equal(await evaluate(`${input}.value`), '');
  await press('Escape', 27);

  const sorted = samples.sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1].toFixed(1);
  console.log(`PASS: Find in 482+ messages at 1280 and 620 px. Input event to updated count over ${sorted.length} samples: p50 ${percentile(.5)} ms, p95 ${percentile(.95)} ms.`);
}
