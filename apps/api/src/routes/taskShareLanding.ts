import { Hono } from 'hono';
import { TaskShareTargetSchema, taskSharePath } from '@lucidity/shared';

const router = new Hono();

router.get('/:id', (c) => {
  const target = TaskShareTargetSchema.safeParse({
    taskId: c.req.param('id'),
    commentId: c.req.query('commentId'),
  });
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex');
  if (!target.success) return c.text('This Lucidity link is invalid.', 400);

  const deepLink = `lucidity:/${taskSharePath(target.data)}`;
  const kind = target.data.commentId ? 'comment' : 'task';
  // Only the app's authenticated API can return the shared content.
  return c.html(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open ${kind} in Lucidity</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 17px/1.5 system-ui, sans-serif; background: Canvas; color: CanvasText; }
main { max-width: 26rem; padding: 24px; text-align: center; }
h1 { font-size: 1.5rem; } p { opacity: .7; }
a { display: inline-block; padding: .8rem 1.6rem; border-radius: 12px; background: #0A84FF; color: white; text-decoration: none; font-weight: 600; }
</style></head><body><main>
<h1>Open ${kind} in Lucidity</h1>
<p>Sign in with an account that has access to this task.</p>
<a href="${deepLink}">Open in Lucidity</a>
<p>If you don't have Lucidity, install it first, then open this link again.</p>
</main></body></html>`);
});

export default router;
