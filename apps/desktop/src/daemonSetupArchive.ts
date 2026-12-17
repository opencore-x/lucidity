import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Parser, Unpack } from 'tar';

export const setupArchiveName = 'runtime.tgz';
export const maxSetupBytes = 2 * 1024 ** 3;
export type SetupArchiveSeal = { manifestSha256: string; archiveSha256: string };

export async function setupFile(root: string, relative: string) {
  const file = path.join(root, relative);
  const info = await lstat(file);
  if (!info.isFile() || await realpath(file) !== file) throw Error('Setup payload verification failed.');
  return { file, info };
}

export async function sha256File(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function streamArchive(root: string, output: Parser, expectedDigest?: string) {
  const { file, info } = await setupFile(root, setupArchiveName);
  if (!info.size || info.size > maxSetupBytes + 32 * 1024 ** 2) throw Error('Invalid setup archive size.');
  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(createReadStream(file), new Transform({
    transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > info.size) { done(Error('Setup archive size changed.')); return; }
      hash.update(chunk);
      done(null, chunk);
    },
  }), output);
  const archiveSha256 = hash.digest('hex');
  if (bytes !== info.size || (expectedDigest && archiveSha256 !== expectedDigest))
    throw Error('Setup archive verification failed.');
  return { archiveSha256, archiveBytes: bytes };
}

const limits = { strict: true, maxDecompressionRatio: 1000, maxMetaEntrySize: 64 * 1024 };

function archiveInventory(files: Record<string, string>) {
  const seen = new Set<string>();
  let unpackedBytes = 0;
  let invalid = false;
  return {
    include(name: string, entry: { size: number; type?: string }) {
      const allowed = entry.type === 'File' && Object.hasOwn(files, name) && !seen.has(name)
        && Number.isSafeInteger(entry.size) && entry.size >= 0 && (unpackedBytes += entry.size) <= maxSetupBytes;
      if (allowed) seen.add(name);
      else invalid = true;
      return allowed;
    },
    assertComplete() {
      if (invalid || seen.size !== Object.keys(files).length) throw Error('Unexpected, missing or oversized setup archive entry.');
      return unpackedBytes;
    },
  };
}

/** Verify the complete stream without extracting or holding a runtime in memory. */
export async function readSetupArchive(root: string, files: Record<string, string>, expectedDigest?: string) {
  const inventory = archiveInventory(files);
  let invalid = false;
  const parser = new Parser({
    ...limits,
    filter(name, entry) {
      const allowed = inventory.include(name, entry);
      if (!allowed) parser.abort(Error('Unexpected or oversized setup archive entry.'));
      return allowed;
    },
    onReadEntry(entry) {
      const hash = createHash('sha256');
      entry.on('data', bytes => hash.update(bytes));
      entry.on('end', () => { if (hash.digest('hex') !== files[entry.path]) invalid = true; });
    },
  });
  const sizes = await streamArchive(root, parser, expectedDigest);
  if (invalid) throw Error('Setup archive file verification failed.');
  return { ...sizes, unpackedBytes: inventory.assertComplete() };
}

/** Extract only the verified bytes into a new private directory on the retained filesystem. */
export async function extractSetupArchive(root: string, files: Record<string, string>, node: string, destination: string,
  expectedDigest?: string) {
  const archiveSha256 = expectedDigest ?? (await readSetupArchive(root, files)).archiveSha256;
  const inventory = archiveInventory(files);
  // Check the compressed digest while extracting. Reject changed resources
  // before the temporary slot can be promoted, and never write non-inventory paths.
  await streamArchive(root, new Unpack({ ...limits, cwd: destination, noMtime: true,
    filter: inventory.include }), archiveSha256);
  inventory.assertComplete();
  await chmod(path.join(destination, node), 0o700);
}
