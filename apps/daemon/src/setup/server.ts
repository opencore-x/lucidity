import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { hostname } from 'node:os';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  unlinkSync,
  linkSync,
  lstatSync,
  renameSync,
} from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { z } from 'zod';
import { HOSTED_API_URL, PAIRING_WEB_ORIGIN, isHostedApiUrl } from '@lucidity/shared';
import {
  ClaudeAgentExecutor,
  CodexExecutor,
  providerFailure,
} from '@lucidity/runtime';
import { CONFIG_DIR } from '../config.js';
import { computerId } from '../room/computer.js';
import { localSetupPage } from './page.js';
import {
  createClientSetup,
  CLIENT_IDS,
  type ClientStatus,
} from '../mcp/clients.js';

const clientChoices = z.array(z.enum(CLIENT_IDS)).max(2).default([]);

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const configHash = z.string().regex(/^[a-f0-9]{64}$/);
const pendingSchema = z.object({
  id: z.string().uuid(),
  code: z.string().regex(/^[A-F0-9]{24}$/),
  expiresAt: z.string().datetime(),
  secret: z.string().regex(/^[a-f0-9]{64}$/),
  key: z.string().regex(/^luc_pc_[a-f0-9]{64}$/),
  apiUrl: z.string().url(),
  name: z.string().min(1).max(120),
  replaceConfigHash: configHash.optional(),
  setup: z.object({ accountId: z.uuid(), computerId: z.uuid() }).optional(),
});
type Pending = z.infer<typeof pendingSchema>;
export function setupApiUrl(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  )
    throw new Error('Use the API origin without a path or credentials.');
  if (
    url.protocol !== 'https:' &&
    !(
      url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    )
  )
    throw new Error(
      'Setup requires HTTPS, except for a local development API.',
    );
  return url.origin;
}
export function writeNewSetupConfig(
  dir: string,
  config: Record<string, unknown>,
) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = join(dir, `.setup-${randomBytes(8).toString('hex')}.json`);
  writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  try {
    linkSync(temporary, join(dir, 'config.json'));
  } finally {
    unlinkSync(temporary);
  }
}

const sameServer = (a: string, b: string) =>
  a === b || (isHostedApiUrl(a) && isHostedApiUrl(b));

function readPairingConfig(path: string, apiUrl: string) {
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular computer configuration file.');
  const raw = readFileSync(path);
  const config = z.looseObject({
    apiKey: z.string().startsWith('luc_'),
    apiUrl: z.string().optional(),
  }).parse(JSON.parse(raw.toString('utf8')));
  if (!sameServer(setupApiUrl(config.apiUrl || 'http://localhost:3001'), apiUrl))
    throw new Error('This computer is configured for a different Lucidity server.');
  return { hash: sha(raw), config };
}

function savedCredentialMatches(path: string, pending: Pending) {
  try { return readPairingConfig(path, pending.apiUrl).config.apiKey === pending.key; }
  catch { return false; }
}

function replaceSetupCredential(path: string, pending: Pending) {
  const { hash, config } = readPairingConfig(path, pending.apiUrl);
  // Recover an interrupted finish after the atomic write already committed.
  if (config.apiKey === pending.key) return;
  if (hash !== pending.replaceConfigHash)
    throw new Error('Computer configuration changed. Verify it again before reconnecting.');
  writeSetupFile(path, { ...config, apiKey: pending.key }, () => {
    if (readPairingConfig(path, pending.apiUrl).hash !== hash)
      throw new Error('Computer configuration changed. Verify it again before reconnecting.');
  });
}

function writeSetupFile(path: string, value: unknown, beforeReplace?: () => void) {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', {
    flag: 'wx', mode: 0o600, flush: true,
  });
  try {
    beforeReplace?.();
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}
function acquireSetupLock(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'setup.lock');
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, 'utf8'));
    if (!Number.isInteger(pid) || pid < 1)
      throw new Error(
        'The saved setup lock is invalid. Your configuration has not been changed.',
      );
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') alive = false;
    }
    if (alive)
      throw new Error(
        'Setup is already open for this computer. Return to its browser window.',
      );
    unlinkSync(path);
  }
  writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 });
  return () => {
    if (existsSync(path) && readFileSync(path, 'utf8') === String(process.pid))
      unlinkSync(path);
  };
}
export async function checkSetupProviders() {
  return Promise.all(
    (['claude', 'codex'] as const).map(async (id) => {
      const executor =
        id === 'claude' ? new ClaudeAgentExecutor() : new CodexExecutor();
      try {
        await executor.models();
        return {
          id,
          label: id === 'claude' ? 'Claude' : 'Codex',
          auth: 'authenticated',
          message: '',
        };
      } catch (e) {
        const health = providerFailure(e) ?? { auth: 'unknown', problem: 'unavailable' };
        return {
          id,
          label: id === 'claude' ? 'Claude' : 'Codex',
          auth: health.auth === 'authenticated' ? 'unknown' : health.auth,
          message:
            health.problem === 'login'
              ? id === 'claude'
                ? 'Sign in with Claude Code on this computer, then check again.'
                : 'Run codex login on this computer, then check again.'
              : 'Could not check this provider. Confirm it is installed and your network is available, then check again.',
        };
      } finally {
        await executor.dispose();
      }
    }),
  );
}

export interface SetupOptions {
  apiUrl?: string;
  directory?: string;
  fetch?: typeof globalThis.fetch;
  providers?: typeof checkSetupProviders;
  clients?: ReturnType<typeof createClientSetup>;
  /** Supplied by the packaged bootstrap, never by a browser request. */
  background?: { install: () => Promise<void> };
  /** Private token handoff to the desktop that verified the existing pairing. */
  app?: boolean;
  onFinish?: (start: boolean) => void;
}
export async function createSetupServer(options: SetupOptions = {}) {
  const apiUrl = setupApiUrl(
    options.apiUrl ?? process.env.LUCIDITY_API_URL ?? HOSTED_API_URL,
  );
  const dir = options.directory ?? CONFIG_DIR;
  const pendingPath = join(dir, 'setup-pending.json');
  const configPath = join(dir, 'config.json');
  const clients = options.clients ?? createClientSetup({ configPath });
  const token = randomBytes(32).toString('hex');
  const nonce = randomBytes(18).toString('base64');
  let pending: Pending | undefined;
  let finished = false;
  let mutation = false;
  let providerCheck: ReturnType<typeof checkSetupProviders> | undefined;
  const loadPending = () => {
    const existing = existsSync(configPath);
    if ((existing && !options.app) || !existsSync(pendingPath)) return;
    const parsed = pendingSchema.safeParse(
      JSON.parse(readFileSync(pendingPath, 'utf8')),
    );
    if (!parsed.success)
      throw new Error(
        'Saved setup is invalid. Your existing configuration has not been changed.',
      );
    if (!sameServer(parsed.data.apiUrl, apiUrl))
      throw new Error(
        'A connection is pending for a different Lucidity server. Finish or cancel it using that server before starting again.',
      );
    if (parsed.data.replaceConfigHash && !parsed.data.setup)
      throw new Error('Saved reconnection is missing its desktop account.');
    if (options.app && existing && savedCredentialMatches(configPath, parsed.data)) {
      // The previous finish saved the credential before it could clear its receipt.
      unlinkSync(pendingPath);
      return;
    }
    if (options.app || (!existing && !parsed.data.setup)) pending = parsed.data;
    else throw new Error('Resume the pending connection in the desktop app.');
  };
  const api = async (path: string, body: unknown) => {
    const response = await (options.fetch ?? fetch)(
      apiUrl + '/api/auth/computers/' + path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      },
    );
    const value = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        response.status === 404
          ? 'This Lucidity server does not support guided setup yet. Update the server before trying again.'
          : typeof value.error === 'string'
            ? value.error
            : 'Lucidity could not be reached. Check your connection and try again.',
      );
    return value;
  };
  // A desktop switch may have committed before the short-lived approval
  // expired. Never cancel a credential on the strength of a local timestamp.
  const receiptOwner = async (receipt: Pending) => {
    const response = await (options.fetch ?? fetch)(apiUrl + '/api/users/me', {
      headers: { Authorization: 'Bearer ' + receipt.key }, redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) return;
    if (!response.ok) throw new Error('Could not verify the saved computer connection.');
    return z.object({ id: z.uuid() }).parse(await response.json()).id;
  };
  const approvalOrigin = isHostedApiUrl(apiUrl)
    ? PAIRING_WEB_ORIGIN
    : apiUrl;
  const publicState = () => ({
    background: !!options.background,
    ...(pending
      ? {
          name: pending.name,
          code: pending.code,
          ...(options.app && pending.setup ? { accountId: pending.setup.accountId } : {}),
          approvalUrl: `${approvalOrigin}/connect-computer#code=${pending.code}${options.background ? '&from=setup' : ''}`,
        }
      : {}),
  });
  const removePending = () => {
    if (pending && existsSync(pendingPath)) unlinkSync(pendingPath);
    pending = undefined;
  };
  async function body(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 2048) throw new Error('Request too large.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  }
  const send = (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  let origin = '';
  const releaseLock = acquireSetupLock(dir);
  try { loadPending(); }
  catch (error) { releaseLock(); throw error; }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    );
    if (req.headers.host !== new URL(origin).host)
      return send(res, 403, { error: 'Unrecognized setup host.' });
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(localSetupPage(nonce));
      return;
    }
    const provided = req.headers['x-setup-token'];
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json' ||
      typeof provided !== 'string' ||
      !/^[a-f0-9]{64}$/.test(provided) ||
      !timingSafeEqual(Buffer.from(provided), Buffer.from(token))
    )
      return send(res, 403, {
        error: 'This setup session is unavailable. Run lucidity setup again.',
      });
    try {
      const input = await body(req);
      if (finished) return send(res, 409, { error: 'Setup has finished.' });
      if (req.url === '/api/state')
        return send(res, 200, {
          existing: existsSync(configPath),
          ...publicState(),
        });
      if (req.url === '/api/poll') {
        if (!pending) throw new Error('Start a connection first.');
        return send(
          res,
          200,
          await api('poll', { id: pending.id, secret: pending.secret }),
        );
      }
      if (req.url === '/api/providers') {
        providerCheck ??= (options.providers ?? checkSetupProviders)().finally(
          () => {
            providerCheck = undefined;
          },
        );
        return send(res, 200, { providers: await providerCheck });
      }
      if (req.url === '/api/clients')
        return send(res, 200, { clients: await clients.inspect() });
      if (mutation)
        return send(res, 409, { error: 'A setup step is already running.' });
      mutation = true;
      try {
        if (req.url === '/api/start-background') {
          z.object({}).strict().parse(input);
          if (!options.background) throw new Error('This setup does not include a background installer.');
          if (!existsSync(configPath)) throw new Error('Finish connecting your account first.');
          if (pending?.replaceConfigHash && !savedCredentialMatches(configPath, pending))
            throw new Error('Finish reconnecting this computer before starting its background service.');
          await options.background.install();
          finished = true;
          send(res, 200, { ok: true });
          setTimeout(() => {
            server.close();
            // The OS service owns the daemon. Never also start a foreground copy.
            options.onFinish?.(false);
          }, 500);
          return;
        }
        if (req.url === '/api/configure-clients') {
          if (!existsSync(configPath))
            throw new Error('Finish connecting your account first.');
          const selected = z
            .object({ clients: clientChoices })
            .parse(input).clients;
          return send(res, 200, { clients: await clients.configure(selected) });
        }
        if (req.url === '/api/begin') {
          const { restart, replaceConfigHash, accountId } = z
            .object({ restart: z.boolean().optional(), replaceConfigHash: configHash.optional(), accountId: z.uuid().optional() })
            .parse(input);
          if (replaceConfigHash && !options.app)
            throw new Error('Reconnecting an existing computer requires the desktop app.');
          if (options.app && !accountId) throw new Error('Sign in to the desktop app before connecting this computer.');
          if (existsSync(configPath) && !replaceConfigHash)
            throw new Error(
              'This computer is already configured. Your settings have been kept.',
            );
          let saved;
          if (replaceConfigHash) {
            saved = readPairingConfig(configPath, apiUrl);
            if (saved.hash !== replaceConfigHash)
              throw new Error('Computer configuration changed. Verify it again before reconnecting.');
          }
          if (options.app && pending && Date.parse(pending.expiresAt) <= Date.now()) {
            if (await receiptOwner(pending))
              throw new Error('Finish the approved connection before starting a new one.');
            removePending();
          }
          if (pending?.replaceConfigHash && pending.replaceConfigHash !== replaceConfigHash)
            throw new Error('A reconnection is pending for another configuration. Finish or cancel it before starting again.');
          const setup = options.app && accountId
            ? { accountId, computerId: z.uuid().parse(computerId(join(dir, 'computer-id'))) }
            : undefined;
          if (pending && options.app &&
              (pending.setup?.accountId !== setup?.accountId || pending.setup?.computerId !== setup?.computerId))
            throw new Error('A connection is pending for another account or computer. Cancel it before starting again.');
          if (
            pending &&
            !restart &&
            new Date(pending.expiresAt).getTime() > Date.now()
          )
            return send(res, 200, publicState());
          if (pending) {
            await api('cancel', { id: pending.id, secret: pending.secret });
            removePending();
          }
          const secret = randomBytes(32).toString('hex');
          const key = 'luc_pc_' + randomBytes(32).toString('hex');
          const name = (typeof saved?.config.machineName === 'string' && saved.config.machineName.trim() ||
            hostname()).slice(0, 120) || 'My computer';
          const created = await api('begin', {
            name,
            secretHash: sha(secret),
            keyHash: sha(key),
            ...(setup ? { setup } : {}),
          });
          const next = pendingSchema.parse({
            ...created,
            secret,
            key,
            apiUrl,
            name,
            replaceConfigHash,
            setup,
          });
          writeSetupFile(pendingPath, next);
          pending = next;
          return send(res, 200, publicState());
        }
        if (req.url === '/api/finish') {
          const preferences = z
            .object({
              // Optional: a provider sign-in never blocks pairing. The app's
              // AI accounts settings can finish it after setup.
              provider: z.enum(['claude', 'codex']).optional(),
              // Everything is on by default. Setup shows what it switches on
              // instead of asking; each part can be turned off in Settings.
              tasks: z.boolean().default(true),
              memory: z.boolean().default(true),
              scheduledWork: z.boolean().default(false),
              // Omitted means every AI app found on this computer.
              clients: z.array(z.enum(CLIENT_IDS)).max(2).optional(),
            })
            .parse(input);
          if (!pending) throw new Error('Connect your account first.');
          if (options.app && (!pending.setup ||
              pending.setup.computerId !== computerId(join(dir, 'computer-id'))))
            throw new Error('This connection does not match the desktop computer. Cancel it before starting again.');
          const approved = options.app && pending.setup && Date.parse(pending.expiresAt) <= Date.now()
            ? (await receiptOwner(pending)) === pending.setup.accountId
            : (await api('poll', { id: pending.id, secret: pending.secret })).status === 'approved';
          if (!approved)
            throw new Error(
              'Approve this computer in your Lucidity account first.',
            );
          if (pending.replaceConfigHash) {
            replaceSetupCredential(configPath, pending);
            removePending();
            return send(res, 200, { ok: true, clients: [], backgroundPending: !!options.background });
          }
          let provider = preferences.provider;
          let providerReady = false;
          let providers: Awaited<ReturnType<typeof checkSetupProviders>> = [];
          try {
            providers = await (options.providers ?? checkSetupProviders)();
            const ready = providers
              .filter((p) => p.auth === 'authenticated')
              .map((p) => p.id);
            provider ??= ready[0] ?? 'claude';
            providerReady = ready.includes(provider);
          } catch {
            provider ??= 'claude';
          }
          writeNewSetupConfig(dir, {
            apiKey: pending.key,
            apiUrl,
            machineName: pending.name,
            chatProvider: provider,
            codeProvider: provider,
            chatModel: 'default',
            codeModel: 'default',
            delivery: 'stdout',
            scheduledWork: preferences.scheduledWork,
            reflect: false,
            weeklyReview: preferences.scheduledWork,
            capabilities: {
              tasks: preferences.tasks,
              memory: preferences.memory,
              connected: false,
              automations: true,
            },
            repos: [],
          });
          removePending();
          let clientResults: ClientStatus[] = [];
          let wanted = preferences.clients ?? [];
          try {
            wanted =
              preferences.clients ??
              (await clients.inspect())
                .filter((c) => c.status === 'available')
                .map((c) => c.id);
          } catch {
            // An app check that fails leaves the user to run lucidity setup-mcp.
          }
          if (wanted.length) {
            try {
              clientResults = await clients.configure(wanted);
            } catch {
              // Pairing has succeeded. A client-config failure must not send the
              // user back through pairing or revoke the saved credential.
              clientResults = wanted.map((id) => ({
                id,
                label: id === 'claude' ? 'Claude Code' : 'Codex',
                status: 'error',
                message:
                  'Your account is connected. Run lucidity setup-mcp to finish adding your tools.',
              }));
            }
          }
          if (options.background) {
            // Pairing is durable even if registration fails or setup is closed.
            // The page asks for start-background next, and can retry it alone.
            return send(res, 200, { ok: true, clients: clientResults, backgroundPending: true, provider, providerReady, providers });
          }
          finished = true;
          send(res, 200, { ok: true, clients: clientResults, provider, providerReady, providers });
          setTimeout(() => {
            server.close();
            options.onFinish?.(true);
          }, 500);
          return;
        }
        if (req.url === '/api/cancel') {
          if (options.app && pending && savedCredentialMatches(configPath, pending))
            throw new Error('This connection has already been saved.');
          if (pending)
            await api('cancel', { id: pending.id, secret: pending.secret });
          removePending();
          finished = true;
          send(res, 200, { ok: true });
          setTimeout(() => {
            server.close();
            options.onFinish?.(false);
          }, 500);
          return;
        }
        send(res, 404, { error: 'Unknown setup action.' });
      } finally {
        mutation = false;
      }
    } catch (e) {
      send(res, 400, {
        error:
          e instanceof z.ZodError
            ? 'Invalid setup choice.'
            : e instanceof Error
              ? e.message
              : 'Setup could not finish.',
      });
    }
  });
  server.once('close', releaseLock);
  server.once('error', releaseLock);
  server.requestTimeout = 20000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Could not open setup.');
  origin = 'http://127.0.0.1:' + address.port;
  const expires = setTimeout(
    () => {
      server.closeAllConnections();
      server.close();
      options.onFinish?.(false);
    },
    30 * 60 * 1000,
  );
  expires.unref();
  server.on('close', () => clearTimeout(expires));
  return { server, url: origin + '/#session=' + token, token, origin };
}

/** Hands the private session to Lucidity Build, which runs the same steps as the
 * page. The token goes only to the parent process's pipe, never to a browser. */
export const APP_SETUP_HANDOFF = 'lucidityBuildSetup';
export async function runSetup(options: Pick<SetupOptions, 'background' | 'app'> = {}): Promise<boolean> {
  const { app, ...setup } = options;
  return new Promise<boolean>((resolve, reject) => {
    void createSetupServer({ ...setup, app, onFinish: resolve }).then(({ url, origin, token }) => {
      if (app) {
        process.stdout.write(JSON.stringify({ [APP_SETUP_HANDOFF]: 1, origin, token }) + '\n');
        return;
      }
      console.error('Open this private setup link on this computer:\n' + url);
      const command =
        process.platform === 'darwin'
          ? 'open'
          : process.platform === 'win32'
            ? 'rundll32'
            : 'xdg-open';
      const args =
        process.platform === 'win32'
          ? ['url.dll,FileProtocolHandler', url]
          : [url];
      const child = spawn(command, args, {
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => {});
      child.unref();
    }, reject);
  });
}
