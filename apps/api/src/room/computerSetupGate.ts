// There is one live relay. Database row locks separately serialize durable writes.
const changing = new Set<string>();
let generation = 0;

export const computerSetupChanging = (userId: string) => changing.has(userId);
export const computerSetupEpoch = () => generation;

export function reserveComputerSetup(userId: string) {
  if (changing.has(userId)) return;
  changing.add(userId);
  return (committed: boolean) => {
    if (committed) generation++;
    changing.delete(userId);
  };
}
