import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { z } from 'zod';
import { CodingActivitySessionSchema } from '@lucidity/shared';

export const CodingActivity = Platform.OS === 'ios' ? requireOptionalNativeModule<{
  configure(user: string | null, session: string | null): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
  prepare(apiURL: string): Promise<{ id: string; token: string; appId: string; environment: string; registered: boolean; expiresAt: number }>;
  start(id: string, computerId: string, expiresAt: number, state: string): Promise<void>;
  disable(): Promise<void>;
}>('CodingActivity') : null;
export const ActivityResponse = z.object({ available: z.boolean(), activity: z.object({ computerId: z.string(), state: z.object({
  sessions: z.array(CodingActivitySessionSchema).max(3), total: z.number().int().min(0).max(32),
  running: z.number().int().nonnegative(), attention: z.number().int().nonnegative(),
  connected: z.boolean(), updatedAt: z.number().int().nonnegative(),
}) }).nullable() });
export const useCodingActivitySetting = create<{ enabled: boolean; available: boolean; error: string | null; refresh: () => Promise<void> }>(() => ({
  enabled: false, available: false, error: null, refresh: async () => {},
}));
export async function disableCodingActivity() {
  useCodingActivitySetting.setState({ enabled: false });
  await CodingActivity?.disable();
}
