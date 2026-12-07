import { Hono } from 'hono';
import { findOrgByJoinToken } from '../lib/orgJoinLink.js';
import { publicHandoffPage } from './publicHandoff.js';

/**
 * The web page an organization's join link opens, at `/join/:token`.
 *
 * Same job as `inviteLanding.ts` for the other kind of link: a shared URL is opened
 * by a browser, so something has to answer it and hand off to the app. Joining
 * itself only happens in the app, after a tap.
 */
const router = new Hono();

router.get('/:token', async (c) => {
  const token = c.req.param('token');
  // The token in this URL lets its holder ask to join.
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex');

  const link = await findOrgByJoinToken(token);
  if (!link) {
    return c.html(
      publicHandoffPage({
        heading: "This invite link isn't valid",
        detail: 'It may have been reset. Ask whoever sent it for a new one.',
      }),
      404,
    );
  }

  return c.html(
    publicHandoffPage({
      heading: `Join ${link.org.name} on Lucidity`,
      detail:
        link.mode === 'auto_join'
          ? 'Open this link on a phone with Lucidity to join.'
          : 'Open this link on a phone with Lucidity to ask to join. An admin approves each request.',
      deepLink: `lucidity://join/${encodeURIComponent(token)}`,
      autoOpen: true,
      fine: 'Joining happens in the Lucidity phone app. On a computer, open this link on your phone instead. No app yet? Ask whoever sent this how to get it, then open the link again.',
    }),
  );
});

export default router;
