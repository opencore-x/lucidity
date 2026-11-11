import { createServer } from 'vite';
import { context } from 'esbuild';
import electron from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer as createPortReservation } from 'node:net';
import { mainBuildOptions } from './main-build-options.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
let child, compiler, server, restarting = false, stopping = false;
const nonce = randomBytes(24).toString('base64');
try {
  const reservation = createPortReservation();
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(0, '127.0.0.1', resolve);
  });
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  server = await createServer({
    html: { cspNonce: nonce },
    server: { host: '127.0.0.1', port, strictPort: true, hmr: { protocol: 'ws', host: '127.0.0.1', clientPort: port } },
    plugins: [{
      name: 'lucidity-development-csp',
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          return html.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`)
            .replace("connect-src 'self'", `connect-src 'self' ws://127.0.0.1:${port}`);
        },
      },
    }],
  });
  await server.listen();
  const origin = `http://127.0.0.1:${port}`;
  console.log(`Lucidity renderer hot reload: ${origin}`);
  const launch = () => {
    const env = { ...process.env, LUCIDITY_CODE_DEV_ORIGIN: origin };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(electron, ['.', ...process.argv.slice(2)], { env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
    child.once('error', error => { console.error(error); void stop(1); });
    child.once('close', code => {
      child = undefined;
      if (restarting && !stopping) { restarting = false; launch(); }
      else void stop(code ?? 0);
    });
  };
  compiler = await context({
    ...mainBuildOptions(),
    plugins: [{ name: 'restart-electron', setup(build) {
      build.onEnd(result => {
        if (result.errors.length || stopping) return;
        if (!child) launch();
        else if (!restarting) {
          restarting = true;
          child.send('lucidity:dev-close');
        }
      });
    } }],
  });
  await compiler.watch();
  process.once('SIGINT', () => void stop(0));
  process.once('SIGTERM', () => void stop(0));
} catch (error) {
  console.error(error);
  await stop(1);
}

async function stop(code) {
  if (stopping) return;
  stopping = true;
  if (child) {
    const exited = new Promise(resolve => child.once('close', resolve));
    if (child.connected) child.send('lucidity:dev-close');
    await exited;
  }
  await compiler?.dispose();
  await server?.close();
  process.exitCode = code;
}
