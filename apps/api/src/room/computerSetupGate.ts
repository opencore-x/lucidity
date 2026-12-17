// There is one live relay. Database row locks separately serialize durable writes.
const changing = new Set<string>();
const generations = new Map<string, number>();

export const computerSetupChanging = (userId: string) => changing.has(userId);
export const computerSetupEpoch = (userId: string) => generations.get(userId) ?? 0;

export function reserveComputerSetup(userId: string) {
  if (changing.has(userId)) return;
  changing.add(userId);
  return (committed: boolean) => {
    if (committed) generations.set(userId, computerSetupEpoch(userId) + 1);
    changing.delete(userId);
  };
}
