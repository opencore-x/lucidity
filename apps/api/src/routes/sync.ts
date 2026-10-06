import { Hono } from 'hono';
import { getCurrentUser } from '../lib/auth.js';
import {
  issuePowerSyncCredentials,
  powerSyncConfig,
} from '../lib/powerSyncCredentials.js';

const router = new Hono();

router.get('/keys', (c) => {
  const config = powerSyncConfig();
  return config
    ? c.json({ keys: [config.jwk] })
    : c.json({ error: 'Task sync is not configured.' }, 503);
});

router.post('/credentials', async (c) => {
  const user = await getCurrentUser(c);
  const config = powerSyncConfig();
  if (!config)
    return c.json(
      { error: 'Task sync is not configured.', code: 'SYNC_NOT_CONFIGURED' },
      503,
    );
  return c.json(issuePowerSyncCredentials(config, user.id));
});

export default router;
