import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
const directory = path.resolve(import.meta.dirname, '..');
process.chdir(directory);
const performanceMode = process.argv.includes('--performance');
const env = {
  ...process.env,
  FIXTURE_SIZE: performanceMode ? '10000' : '1000',
};
const children = [];
async function freePort(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  await new Promise((resolve) => server.close(resolve));
}
async function command(file, args = [], background = false) {
  const child = spawn(process.execPath, [file, ...args], {
    cwd: directory,
    env,
    stdio: background ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  children.push(child);
  if (background) {
    const log = createWriteStream(
      `.runtime/${file.includes('service-image') ? 'service' : 'api'}.log`,
    );
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    return child;
  }
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw Error(`${file} exited ${code ?? signal}`);
  return child;
}
async function ready(url, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw Error(`${url}: service exited ${child.exitCode}`);
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(`Service readiness timed out: ${url}`);
}
try {
  await freePort(55081);
  await freePort(55083);
  await mkdir('.runtime', { recursive: true });
  await command('src/setup.mjs');
  const sync = await command(
    'node_modules/@powersync/service-image/lib/entry.js',
    ['start', '-c', '.runtime/service.yaml'],
    true,
  );
  const api = await command('src/api.mjs', [], true);
  await ready('http://127.0.0.1:55081/probes/liveness', sync);
  await ready('http://127.0.0.1:55083/health', api);
  const replicationDeadline = Date.now() + 30000;
  while (
    !(await readFile('.runtime/service.log', 'utf8')).includes(
      'Activated new replication stream',
    )
  ) {
    if (sync.exitCode !== null || Date.now() > replicationDeadline)
      throw Error(
        'PowerSync initial replication did not become ready; inspect .runtime/service.log',
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await command(performanceMode ? 'src/performance.mjs' : 'src/acceptance.mjs');
} finally {
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  }
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null) return;
      const force = setTimeout(() => child.kill('SIGKILL'), 3000);
      await once(child, 'exit');
      clearTimeout(force);
    }),
  );
}
