import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pairedLanClientEnrollment } from '@lucidity/shared/paired-lan-client-enrollment';
import { pairedLanClientStore } from '@lucidity/shared/paired-lan-client-store';
import type { CredentialEncryption } from './auth.js';

const fileLimit = 1024 * 1024;
type Options = Omit<Parameters<typeof pairedLanClientEnrollment>[0], 'protectedClient'> &
  Pick<Parameters<typeof pairedLanClientStore>[0], 'native'> & {
    directory: string;
    encryption: CredentialEncryption;
  };

/** Desktop main process bridge. The platform TLS identity owner keeps the key. */
export function desktopPairedLanProvisioning(options: Options) {
  const file = join(options.directory, 'paired-lan-enrollment.enc');
  const protectedClient = pairedLanClientStore({
    current: options.current, now: options.now, native: options.native,
    storage: {
      async read() {
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
          .catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
        if (!handle) return null;
        try {
          const info = await handle.stat();
          if (!info.isFile() || info.nlink !== 1 || info.size > fileLimit ||
              (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0)) ||
              !await options.encryption.available()) throw Error('Paired LAN credential storage is unavailable.');
          const data = Buffer.alloc(info.size);
          if ((await handle.read(data, 0, data.length, 0)).bytesRead !== info.size) throw Error('Paired LAN credential changed.');
          return await options.encryption.decrypt(data);
        } finally { await handle.close(); }
      },
      async write(value) {
        if (!await options.encryption.available()) throw Error('Paired LAN credential storage is unavailable.');
        const data = await options.encryption.encrypt(value);
        if (data.length > fileLimit) throw Error('Paired LAN credential storage is full.');
        const temporary = file + '.' + randomUUID() + '.tmp';
        try {
          await writeFile(temporary, data, { mode: 0o600, flag: 'wx', flush: true });
          await rename(temporary, file);
          if (process.platform !== 'win32') {
            const directory = await open(options.directory, 'r');
            try { await directory.sync(); } finally { await directory.close(); }
          }
        } finally { await rm(temporary, { force: true }); }
      },
    },
  });
  return pairedLanClientEnrollment({ ...options, protectedClient });
}
