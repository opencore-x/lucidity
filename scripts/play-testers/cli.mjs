import { mkdir, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import {
  ACCOUNT,
  TRACK_URL,
  assertTrack,
  manageTester,
  normalizeEmail,
} from './testers.mjs';

const [command, email, ...extra] = process.argv.slice(2);
const help = `Usage: pnpm play:testers login
       pnpm play:testers check EMAIL
       pnpm play:testers add EMAIL

Uses a dedicated Chrome profile at ~/.lucidity/browser/play-console.
Login opens Chrome; check and add run headlessly and print JSON.
Add preserves existing testers and reads the saved list back after reloading.
The command returns the opt-in link; it does not send email.
Requires Google Chrome and Node.js 20+. The first run installs playwright-core.
Set LUCIDITY_PLAY_PROFILE to use another private profile directory.`;

if (['--help', '-h', undefined].includes(command)) {
  console.log(help);
  process.exit(0);
}
if (
  !['login', 'check', 'add'].includes(command) ||
  extra.length ||
  (command === 'login' && email)
) {
  console.error(help);
  process.exit(1);
}

let context;
try {
  if (command !== 'login') normalizeEmail(email);
  const profile = resolve(
    process.env.LUCIDITY_PLAY_PROFILE ||
      join(homedir(), '.lucidity/browser/play-console'),
  );
  await mkdir(profile, { recursive: true, mode: 0o700 });
  await chmod(profile, 0o700);
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    chromiumSandbox: true,
    headless: command !== 'login',
    // Use Chrome's normal credential store so manual sign-in survives reuse.
    ignoreDefaultArgs: [
      '--enable-automation',
      '--use-mock-keychain',
      '--password-store=basic',
    ],
    viewport: command === 'login' ? null : { width: 1440, height: 1000 },
  });
  context.setDefaultTimeout(30_000);
  let closed = false;
  context.on('close', () => {
    closed = true;
  });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(TRACK_URL, { waitUntil: 'domcontentloaded' });
  if (command === 'login') {
    console.error(
      'Sign in as dev@opencore.in and open the opencore software account. Waiting up to 10 minutes.',
    );
    if (new URL(page.url()).hostname === 'google.play') {
      await page
        .getByRole('link', { name: 'Go to Play Console', exact: true })
        .first()
        .click();
    }
    const deadline = Date.now() + 10 * 60_000;
    let authenticated;
    while (Date.now() < deadline) {
      if (closed)
        throw new Error('Login window closed before account verification.');
      authenticated = context.pages().find((candidate) => {
        const url = new URL(candidate.url());
        return (
          url.origin === 'https://play.google.com' &&
          new RegExp(`^/console/u/\\d+/developers/${ACCOUNT}/`).test(
            url.pathname,
          )
        );
      });
      if (authenticated) break;
      await new Promise((done) => setTimeout(done, 1000));
    }
    if (!authenticated)
      throw new Error('Login timed out. Run login again to continue.');
    await authenticated.goto(TRACK_URL, { waitUntil: 'domcontentloaded' });
    await assertTrack(authenticated);
    console.log(
      JSON.stringify({
        authenticated: true,
        account: 'opencore software',
        profile,
      }),
    );
  } else {
    console.log(
      JSON.stringify(
        await manageTester(page, { email, add: command === 'add' }),
      ),
    );
  }
} catch (error) {
  console.error(error.message);
  if (command === 'add')
    console.error(
      'If saving was interrupted, use check EMAIL before retrying.',
    );
  process.exitCode = 1;
} finally {
  await context?.close();
}
