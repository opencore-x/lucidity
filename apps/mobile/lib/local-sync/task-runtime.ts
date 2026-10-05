import type { AbstractPowerSyncDatabase } from '@powersync/common';

export type TaskRuntime = {
  database: AbstractPowerSyncDatabase;
  userId: string;
  assertActive(): void;
};
let current: TaskRuntime | null = null;
export function registerTaskRuntime(runtime: TaskRuntime) {
  current = runtime;
  return () => {
    if (current === runtime) current = null;
  };
}
export function captureTaskRuntime() {
  if (!current)
    throw new Error('Saved tasks are still opening. Please try again.');
  current.assertActive();
  return current;
}
export async function withTaskRuntime<T>(
  read: (runtime: TaskRuntime) => Promise<T>,
  runtime = captureTaskRuntime(),
): Promise<T> {
  runtime.assertActive();
  const result = await read(runtime);
  runtime.assertActive();
  return result;
}
