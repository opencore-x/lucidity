import type { AbstractPowerSyncDatabase } from '@powersync/common';
import { z } from 'zod';

export const SavedTaskProfile = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  handle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  bio: z.string().nullable(),
});
export async function readTaskProfile(database: AbstractPowerSyncDatabase) {
  const row = await database.getOptional<{ data: string }>(
    "SELECT data FROM task_sync_profile WHERE id = 'self'",
  );
  return row ? SavedTaskProfile.parse(JSON.parse(row.data)) : null;
}
export async function writeTaskProfile(
  database: AbstractPowerSyncDatabase,
  value: unknown,
) {
  const profile = SavedTaskProfile.parse(value);
  await database.execute(
    "INSERT OR REPLACE INTO task_sync_profile (id, data) VALUES ('self', ?)",
    [JSON.stringify(profile)],
  );
  return profile;
}
