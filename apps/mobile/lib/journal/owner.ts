import { z } from 'zod';

/** Cache only the authenticated account mapping, never Journal content or migration state. */
export async function journalOwner(io: {
  read(): Promise<string | null>;
  resolve(): Promise<string>;
  write(value: string): Promise<void>;
}) {
  const cached = await io.read();
  if (cached) {
    try {
      const owner = z.uuidv7().safeParse(JSON.parse(cached).userId);
      if (owner.success) return owner.data;
    } catch {
      /* Invalid local metadata can be refreshed from the signed-in account. */
    }
  }
  const userId = z.uuidv7().parse(await io.resolve());
  await io.write(JSON.stringify({ userId }));
  return userId;
}
