import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

const events = (res: ServerResponse, list: Array<Record<string, unknown>>) => {
  for (const event of list) res.write(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`);
};

/** A loopback stand-in for both model APIs. `down` refuses connections and cuts open ones, the way
 * a lost network does for a client that is between or inside requests. */
export async function fakeModelApi() {
  const sockets = new Set<Socket>();
  /** Model requests that reached the server, by the last user text. */
  const requests: string[] = [];
  const api = {
    requests,
    /** The whole conversation each of those requests carried. */
    history: [] as string[],
    paths: [] as string[],
    /** Stop mid-answer after the first words, until the next `down`. */
    stall: false,
    /** Take the request and send nothing back, until the next `down`. */
    silent: false,
    /** Cut every answer after its first words while staying reachable. */
    cut: false,
    url: '',
    async down() {
      if (!server.listening) return;
      server.close();
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => setImmediate(resolve));
    },
    async up() {
      if (server.listening) return;
      await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
    },
  };
  const read = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>; } catch { return {}; }
  };
  const lastUserText = (items: unknown) => {
    const list = Array.isArray(items) ? items as Array<{ role?: string; content?: unknown }> : [];
    const content = list.filter(item => item.role === 'user').at(-1)?.content;
    return typeof content === 'string' ? content : Array.isArray(content)
      ? (content as Array<{ text?: string }>).map(part => part.text ?? '').join('\n') : '';
  };
  const server = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? '/', 'http://fixture').pathname;
      api.paths.push(`${req.method} ${path}`);
      const body = await read(req);
      if (req.method === 'POST' && (path === '/v1/messages' || path.endsWith('/responses'))) {
        const claude = path === '/v1/messages';
        const text = lastUserText(claude ? body.messages : body.input);
        requests.push(text);
        api.history.push(JSON.stringify(claude ? body.messages : body.input));
        if (api.silent) return;
        const answer = 'Fixture reply';
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        if (claude) {
          events(res, [
            { type: 'message_start', message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: body.model,
              content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer } },
          ]);
          if (api.cut) return void setTimeout(() => res.destroy(), 100);
          if (api.stall) return;
          events(res, [
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
            { type: 'message_stop' },
          ]);
        } else {
          const id = `resp_${requests.length}`, item = `msg_${requests.length}`;
          events(res, [
            { type: 'response.created', response: { id } },
            { type: 'response.output_item.added', output_index: 0, item: { type: 'message', role: 'assistant', id: item, content: [] } },
            { type: 'response.output_text.delta', item_id: item, output_index: 0, content_index: 0, delta: answer },
          ]);
          if (api.cut) return void setTimeout(() => res.destroy(), 100);
          if (api.stall) return;
          events(res, [
            { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: item,
              content: [{ type: 'output_text', text: answer }] } },
            { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 2,
              output_tokens_details: null, total_tokens: 3 } } },
          ]);
        }
        return res.end();
      }
      if (path === '/backend-api/wham/accounts/check') {
        const account = { account_id: 'acct-synthetic', plan_type: 'pro', structure: 'personal', workspace_backend_origin: null };
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ accounts: [account], account_ordering: ['acct-synthetic'], default_account_id: 'acct-synthetic' }));
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
    })().catch(() => res.destroy());
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  api.url = `http://127.0.0.1:${port}`;
  return api;
}
