import { Hono } from 'hono';
import storageRouter from './journalStorage.js';
import { getCurrentUser } from '../lib/auth.js';

const router = new Hono();
// Publishing an explicitly accepted task is the only hosted Journal operation.
router.route('/storage', storageRouter);
router.all('*', async (c) => {
  await getCurrentUser(c);
  c.header('Cache-Control', 'no-store');
  return c.json({
    error: 'Journal uses your personal vault. Open it on a connected Apple device.',
    code: 'JOURNAL_PERSONAL_VAULT',
  }, 410);
});
export default router;
