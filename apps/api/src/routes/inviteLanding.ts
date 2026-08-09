import { Hono } from 'hono';
import { db } from '../lib/db.js';
import { eq, invitations, organizations, users } from '@lucidity/db';

/**
 * The web page an invitation email links to.
 *
 * Not an API route — this is HTML, served at `/invite/:token`, because the thing on
 * the other end of an invite email is a browser and there is nothing else for it to
 * open. Without it the link we send is dead: the apex has no site behind it, and the
 * app's `lucidity://` scheme means nothing to Mail.
 *
 * What it does is hand off to the app and then get out of the way. It tries the
 * custom scheme on load, and shows the same sentence the app's screen does in case
 * that fails — which it will for anyone who hasn't installed Lucidity yet, and that
 * is most of the people who get one of these.
 *
 * This is the stopgap shape. Once the Apple Developer account is through, an
 * `apple-app-site-association` on the same host turns the same URL into a universal
 * link that opens the app directly, and this page becomes the fallback for people
 * without it rather than the main path. Nothing about the token or the route changes
 * when that happens.
 */
const router = new Hono();

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch,
  );

function page(body: { heading: string; detail: string; deepLink?: string }) {
  const openButton = body.deepLink
    ? `<a class="btn" href="${escapeHtml(body.deepLink)}">Open in Lucidity</a>
       <p class="fine">Don't have the app? Install Lucidity first, then open this link again.</p>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lucidity</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 17px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: Canvas; color: CanvasText; padding: 24px;
  }
  main { max-width: 26rem; text-align: center; }
  h1 { font-size: 1.5rem; font-weight: 600; margin: 0 0 .5rem; }
  p { margin: 0 0 1.25rem; opacity: .7; }
  .btn {
    display: inline-block; padding: .8rem 1.6rem; border-radius: 12px;
    background: #0A84FF; color: #fff; text-decoration: none; font-weight: 600;
  }
  .fine { font-size: .85rem; margin: 1.25rem 0 0; }
</style>
${body.deepLink ? `<meta http-equiv="refresh" content="0; url=${escapeHtml(body.deepLink)}">` : ''}
</head>
<body>
  <main>
    <h1>${escapeHtml(body.heading)}</h1>
    <p>${escapeHtml(body.detail)}</p>
    ${openButton}
  </main>
</body>
</html>`;
}

router.get('/:token', async (c) => {
  const token = c.req.param('token');

  const [row] = await db
    .select({
      invitation: invitations,
      orgName: organizations.name,
      inviterName: users.name,
    })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .leftJoin(users, eq(users.id, invitations.invitedBy))
    .where(eq(invitations.token, token));

  // Same 404-for-everything rule as the JSON preview: unknown, revoked and typo'd
  // are one answer, so a token can't be probed for existence from a browser either.
  if (!row || row.invitation.revokedAt) {
    return c.html(
      page({
        heading: "This invitation isn't valid",
        detail:
          'It may have been revoked, or already used. Ask whoever invited you to send a new one.',
      }),
      404,
    );
  }

  const org = row.orgName;

  if (row.invitation.acceptedAt) {
    return c.html(
      page({
        heading: 'This invitation has already been used',
        detail: `If that was you, ${org} is already in your Lucidity.`,
      }),
    );
  }

  if (row.invitation.expiresAt.getTime() < Date.now()) {
    return c.html(
      page({
        heading: 'This invitation has expired',
        detail: `Invitations to ${org} last 30 days. Ask them to send another one.`,
      }),
      410,
    );
  }

  return c.html(
    page({
      heading: row.inviterName
        ? `${row.inviterName} invited you to ${org}`
        : `You've been invited to ${org}`,
      detail: 'Opening Lucidity…',
      deepLink: `lucidity://invite/${encodeURIComponent(token)}`,
    }),
  );
});

export default router;
