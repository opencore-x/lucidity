import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Server } from 'node:http';

/** Advertise only a successfully bound loopback listener. Credentials stay in chat-token. */
export function publishLocalEditor(server: Server, directory: string, computerId: string): void {
  const file = join(directory, 'editor-endpoint.json');
  let published: string | undefined;
  server.once('listening', () => {
    const address = server.address();
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1') return;
    const temporary = `${file}.${randomUUID()}`;
    try {
      mkdirSync(directory, { recursive: true });
      published = JSON.stringify({ version: 1, computerId, port: address.port });
      writeFileSync(temporary, published, { mode: 0o600 });
      renameSync(temporary, file);
    } catch {
      published = undefined;
      try { unlinkSync(temporary); } catch {}
      console.error('[editor] Local discovery is unavailable; desktop reads will use the relay.');
    }
  });
  server.once('close', () => {
    try { if (published && readFileSync(file, 'utf8') === published) unlinkSync(file); } catch {}
  });
}
