import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import {
  ACCOUNT,
  TRACK_URL,
  manageTester,
  normalizeEmail,
} from './testers.mjs';

let browser;
before(async () => {
  browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    headless: true,
  });
});
after(async () => {
  await browser?.close();
});

async function fixture({
  selected = true,
  dropExisting = false,
  loseSave = false,
  companySession = 1,
} = {}) {
  const context = await browser.newContext();
  const initial = ['first@example.com', 'second@example.com'];
  const html = `<!doctype html><html><body>
    <main id="main">
      <div role="checkbox" aria-label="neucleosoft" aria-checked="${selected}">neucleosoft</div>
      <button aria-label="Edit email list neucleosoft" id="edit">Edit list</button>
      <button aria-label="Copy link: https://play.google.com/apps/internaltest/12345">Copy link</button>
      <button disabled>Save</button>
    </main>
    <section id="editor" hidden>
      <input aria-label="List name" value="neucleosoft">
      <input aria-label="Add email addresses" type="email">
      <div id="members"></div>
      <button id="save-changes">Save changes</button>
    </section>
    <section id="confirm" hidden>
      <h2>Save changes to email list?</h2>
      <button id="save">Save</button>
    </section>
    <script>
      const initial = ${JSON.stringify(initial)};
      let saved = JSON.parse(localStorage.getItem('members') || JSON.stringify(initial));
      let staged = [];
      const editor = document.querySelector('#editor');
      const confirm = document.querySelector('#confirm');
      function render() {
        document.querySelector('#members').replaceChildren(...staged.map(email => {
          const button = document.createElement('button');
          button.setAttribute('aria-label', 'Remove email address ' + email);
          button.textContent = email;
          return button;
        }));
      }
      document.querySelector('#edit').onclick = () => {
        staged = [...saved]; render(); editor.hidden = false;
        document.querySelector('#main').setAttribute('aria-hidden', 'true');
      };
      document.querySelector('[aria-label="Add email addresses"]').onkeydown = event => {
        if (event.key === 'Enter') {
          staged.push(event.target.value); event.target.value = '';
          if (${dropExisting}) staged.shift();
          render();
        }
      };
      document.querySelector('#save-changes').onclick = () => { confirm.hidden = false; };
      document.querySelector('#save').onclick = () => {
        localStorage.setItem('saves', String(Number(localStorage.getItem('saves') || 0) + 1));
        if (!${loseSave}) localStorage.setItem('members', JSON.stringify(staged));
        confirm.hidden = true; editor.hidden = true;
        document.querySelector('#main').removeAttribute('aria-hidden');
      };
    </script></body></html>`;
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/console/developers/')) {
      const session =
        url.searchParams.get('authuser') === 'dev@opencore.in'
          ? companySession
          : 0;
      url.pathname = url.pathname.replace(
        '/console/',
        `/console/u/${session}/`,
      );
      url.searchParams.delete('authuser');
    }
    return route.fulfill({
      contentType: 'text/html',
      body:
        `<script>history.replaceState(null, '', ${JSON.stringify(url.href)});</script>` +
        (url.pathname.startsWith(`/console/u/${companySession}/`)
          ? html
          : '<body>Personal account: Review Terms of Service</body>'),
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(1000);
  await page.goto(TRACK_URL);
  return { context, page, initial };
}

test('selects the company login regardless of sign-in order', async () => {
  for (const companySession of [0, 1]) {
    const { context, page } = await fixture({ companySession });
    try {
      assert.equal(
        (await manageTester(page, { email: 'first@example.com' })).present,
        true,
      );
      assert.equal(
        await page.evaluate(() => localStorage.getItem('saves')),
        null,
      );
    } finally {
      await context.close();
    }
  }
});

test('adds one member, preserves existing members, and verifies after reload', async () => {
  const { context, page, initial } = await fixture();
  try {
    const result = await manageTester(page, {
      email: ' NEW@example.com ',
      add: true,
    });
    assert.deepEqual(result, {
      email: 'new@example.com',
      present: true,
      added: true,
      verified: true,
      list: 'neucleosoft',
      optInUrl: 'https://play.google.com/apps/internaltest/12345',
    });
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('members')),
    );
    assert.deepEqual(saved, [...initial, 'new@example.com']);
  } finally {
    await context.close();
  }
});

test('repeated addition and read-only checks make no writes', async () => {
  const { context, page } = await fixture();
  try {
    assert.equal(
      (await manageTester(page, { email: 'first@example.com', add: true }))
        .added,
      false,
    );
    await page.reload();
    assert.equal(
      (await manageTester(page, { email: 'absent@example.com' })).present,
      false,
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem('saves')),
      null,
    );
  } finally {
    await context.close();
  }
});

test('refuses an unselected list or another developer account', async () => {
  const { context, page } = await fixture({ selected: false });
  try {
    await assert.rejects(
      manageTester(page, { email: 'new@example.com', add: true }),
      /not selected/,
    );
    await page.goto(TRACK_URL.replace(ACCOUNT, '123'));
    await assert.rejects(
      manageTester(page, { email: 'new@example.com', add: true }),
      /unavailable/,
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem('saves')),
      null,
    );
  } finally {
    await context.close();
  }
});

test('refuses to save if staging the addition drops another tester', async () => {
  const { context, page } = await fixture({ dropExisting: true });
  try {
    await assert.rejects(
      manageTester(page, { email: 'new@example.com', add: true }),
      /membership did not match/,
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem('saves')),
      null,
    );
  } finally {
    await context.close();
  }
});

test('does not report success when the server did not retain the addition', async () => {
  const { context, page } = await fixture({ loseSave: true });
  try {
    await assert.rejects(
      manageTester(page, { email: 'new@example.com', add: true }),
      /membership did not match/,
    );
    assert.equal(await page.evaluate(() => localStorage.getItem('saves')), '1');
  } finally {
    await context.close();
  }
});

test('rejects multiple addresses and malformed input', () => {
  for (const value of [
    undefined,
    '',
    'a@example.com,b@example.com',
    'a@example.com\nBcc: other@example.com',
    'not-an-email',
  ]) {
    assert.throws(() => normalizeEmail(value), /one valid/);
  }
});
