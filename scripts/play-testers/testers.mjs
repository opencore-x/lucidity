export const ACCOUNT = '6639382142002752974';
export const APP = '4974178728832675580';
export const LIST = 'neucleosoft';
export const TRACK_URL = `https://play.google.com/console/developers/${ACCOUNT}/app/${APP}/tracks/internal-testing?tab=testers&authuser=dev%40opencore.in`;
const REMOVE = 'Remove email address ';

export function normalizeEmail(value) {
  const email = String(value ?? '')
    .trim()
    .toLowerCase();
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(
      email,
    )
  ) {
    throw new Error('Supply one valid tester email address.');
  }
  return email;
}

export async function assertTrack(page) {
  const url = new URL(page.url());
  const path = new RegExp(
    `^/console/u/\\d+/developers/${ACCOUNT}/app/${APP}/tracks/internal-testing$`,
  );
  if (
    url.origin !== 'https://play.google.com' ||
    !path.test(url.pathname) ||
    url.searchParams.get('tab') !== 'testers'
  ) {
    throw new Error(
      'Lucidity internal testers page is unavailable. Run the login command and select dev@opencore.in.',
    );
  }
  const checkbox = page.getByRole('checkbox', { name: LIST, exact: true });
  await checkbox.waitFor({ state: 'visible' });
  if ((await checkbox.getAttribute('aria-checked')) !== 'true') {
    throw new Error(
      'The neucleosoft list is not selected for this track. No changes made.',
    );
  }
}

export async function openList(page) {
  await assertTrack(page);
  await page
    .locator(`button[aria-label="Edit email list ${LIST}"]:visible`)
    .first()
    .click();
  const name = page.getByRole('textbox', { name: 'List name', exact: true });
  await name.waitFor({ state: 'visible' });
  if ((await name.inputValue()) !== LIST)
    throw new Error('Unexpected tester list. No changes made.');
}

export async function members(page) {
  const entries = page.locator(`button[aria-label^="${REMOVE}"]:visible`);
  await entries.first().waitFor({ state: 'visible' });
  return entries.evaluateAll(
    (buttons, prefix) =>
      buttons
        .map((button) =>
          button.getAttribute('aria-label').slice(prefix.length).toLowerCase(),
        )
        .sort(),
    REMOVE,
  );
}

function assertPreserved(before, after, email, exact = false) {
  const expected = new Set([...before, email]);
  if (
    [...expected].some((member) => !after.includes(member)) ||
    (exact && after.length !== expected.size)
  ) {
    throw new Error(
      'Tester membership did not match the intended addition. Check the saved list before retrying.',
    );
  }
}

export async function manageTester(page, { email: input, add = false }) {
  const email = normalizeEmail(input);
  await assertTrack(page);
  const linkLabel = await page
    .getByRole('button', { name: /^Copy link: https:\/\/play\.google\.com\// })
    .getAttribute('aria-label');
  const optInUrl = linkLabel.slice('Copy link: '.length);
  if (
    !/^https:\/\/play\.google\.com\/apps\/internaltest\/\d+$/.test(optInUrl)
  ) {
    throw new Error(
      'Unexpected internal testing opt-in link. No changes made.',
    );
  }
  await openList(page);
  const before = await members(page);
  const present = before.includes(email);
  if (!add || present)
    return {
      email,
      present,
      added: false,
      verified: true,
      list: LIST,
      optInUrl,
    };

  await page
    .getByRole('textbox', { name: 'Add email addresses', exact: true })
    .fill(email);
  await page
    .getByRole('textbox', { name: 'Add email addresses', exact: true })
    .press('Enter');
  await page
    .getByRole('button', { name: `${REMOVE}${email}`, exact: true })
    .waitFor({ state: 'visible' });
  assertPreserved(before, await members(page), email, true);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page
    .getByText('Save changes to email list?', { exact: true })
    .waitFor({ state: 'visible' });
  const confirm = page
    .locator('button:enabled:visible')
    .filter({ hasText: /^Save$/ });
  if ((await confirm.count()) !== 1)
    throw new Error(
      'Could not identify the list save confirmation. No confirmation submitted.',
    );
  await confirm.click();
  await page
    .getByText('Save changes to email list?', { exact: true })
    .waitFor({ state: 'hidden' });
  await page
    .getByRole('textbox', { name: 'List name', exact: true })
    .waitFor({ state: 'hidden' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openList(page);
  assertPreserved(before, await members(page), email);
  return {
    email,
    present: true,
    added: true,
    verified: true,
    list: LIST,
    optInUrl,
  };
}
