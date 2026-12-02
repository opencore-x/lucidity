import { Hono } from 'hono';
import { publicHandoffPage } from './publicHandoff.js';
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
  return c.html(publicHandoffPage({
    heading: `Open ${kind} in Lucidity`,
    detail: 'Sign in with an account that has access to this task.',
    deepLink,
  }));
});

export default router;
