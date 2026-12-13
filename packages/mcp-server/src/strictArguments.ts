import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z, type ZodRawShape } from 'zod';

const isShape = (value: unknown): value is ZodRawShape =>
  typeof value === 'object' && value !== null && !('_def' in value) &&
  (Object.keys(value).length === 0 || Object.values(value).some(entry => typeof entry === 'object' && entry !== null && '_def' in entry));

/** The SDK builds a plain `z.object(shape)` for each tool, which silently drops arguments it
 * does not know, so a misspelt name looks like a working call. Registering through a strict
 * object makes the call fail and name the argument and the valid ones instead. */
export function rejectUnknownArguments(server: McpServer, ignored: Readonly<Record<string, readonly string[]>> = {}) {
  const original = server.tool.bind(server) as (...args: unknown[]) => unknown;
  (server as unknown as { tool: (...args: unknown[]) => unknown }).tool = (name: unknown, ...rest: unknown[]) => {
    const args = [...rest];
    const description = typeof args[0] === 'string' ? args.shift() as string : undefined;
    const callback = args.pop();
    if (!isShape(args[0])) return original(name, ...rest);
    const shape = args.shift() as ZodRawShape;
    const annotations = args.shift() as Record<string, unknown> | undefined;
    const valid = Object.keys(shape);
    const inputSchema = z.object(shape, {
      errorMap: (issue, context) => {
        if (issue.code !== 'unrecognized_keys') return { message: context.defaultError };
        const unknown = issue.keys.map(key => `"${key}"`).join(', ');
        return { message: `Unknown argument${issue.keys.length > 1 ? 's' : ''} ${unknown} for ${String(name)}. ` +
          `Valid: ${valid.length ? valid.join(', ') : 'none'}.` +
          (valid.includes('offset') ? ' Page with offset, using nextOffset from the previous result.' : '') };
      },
    }).strict();
    const tolerated = ignored[String(name)];
    if (tolerated?.length) {
      const parse = inputSchema.safeParseAsync.bind(inputSchema);
      inputSchema.safeParseAsync = (data, params) => parse(data && typeof data === 'object' && !Array.isArray(data)
        ? Object.fromEntries(Object.entries(data).filter(([key]) => !tolerated.includes(key))) : data, params);
    }
    return (server.registerTool as (...args: unknown[]) => unknown).call(server, name,
      { ...(description ? { description } : {}), inputSchema, ...(annotations ? { annotations } : {}) }, callback);
  };
}

/** Arguments older callers still send and the tool deliberately drops, so they are not errors. */
export const IGNORED_ARGUMENTS = {
  send_agent_message: ['continuation'],
  remember: ['requestId'],
  correct_memory: ['requestId'],
  forget: ['requestId'],
} as const;
