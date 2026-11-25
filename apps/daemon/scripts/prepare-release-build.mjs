import { readFile } from 'node:fs/promises';
import { isAbsolute, basename } from 'node:path';
import { z } from 'zod';
import { DaemonReleaseSchema } from '@lucidity/shared';
import { prepareReleaseBuild } from '../dist/updates/installer.js';

// Run on the build machine with the Node distribution that will be bundled.
// Resolves locked dependencies; never starts a service or publishes a release.
try {
  const [config, output, ...extra] = process.argv.slice(2);
  if (!config || !output || !isAbsolute(output) || basename(output) !== 'installations' || extra.length)
    throw Error('Usage: node apps/daemon/scripts/prepare-release-build.mjs CONFIG.json ABSOLUTE_BUILD_DIRECTORY/installations');
  const absolute = z.string().refine(isAbsolute, 'Use absolute source paths');
  const input = z.object({ archive: absolute, release: DaemonReleaseSchema, npmCli: absolute }).strict()
    .parse(JSON.parse(await readFile(config, 'utf8')));
  console.log(JSON.stringify(await prepareReleaseBuild(input.archive, input.release, output, { npmCli: input.npmCli }), null, 2));
} catch (error) { console.error(error); process.exitCode = 1; }
