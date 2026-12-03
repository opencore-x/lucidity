import { Hono } from 'hono';
import { publicHandoffPage } from './publicHandoff.js';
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

const page = (body: { heading: string; detail: string; deepLink?: string }) =>
  publicHandoffPage({ ...body, autoOpen: true });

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
