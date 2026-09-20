import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { McpWiring } from '../mcp/config.js';

const strings = z.record(z.string(), z.string());
const Server = z.union([
  z.object({
    type: z.literal('http'),
    url: z.string().url(),
    headers: strings.optional(),
  }),
  z.object({
    type: z.literal('stdio').optional(),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: strings.optional(),
  }),
]);
const Config = z.object({
  mcpServers: z.object({
    figma: Server.optional(),
    pinterest: Server.optional(),
  }),
  // Community Pinterest server names differ. Explicitly list its read tools; never grant writes.
  pinterestReadTools: z.array(z.string().regex(/^[a-zA-Z0-9_-]+$/)).default([]),
});
export const FIGMA_READ_TOOLS = [
  'whoami',
  'get_figma_skill',
  'get_metadata',
  'get_design_context',
  'get_screenshot',
  'get_variable_defs',
  'get_libraries',
  'search_design_system',
];
export const FIGMA_WRITE_TOOLS = ['use_figma'];

export function designConnections(directory: string) {
  const path = join(directory, 'design-mcp.json');
  const read = () =>
    existsSync(path)
      ? Config.parse(JSON.parse(readFileSync(path, 'utf8')))
      : undefined;
  return {
    status() {
      try {
        const config = read();
        return {
          figma: !!config?.mcpServers.figma,
          pinterest:
            !!config?.mcpServers.pinterest &&
            !!config.pinterestReadTools.length,
        };
      } catch {
        return { figma: false, pinterest: false };
      }
    },
    wiring(runId: string, write: boolean): McpWiring | undefined {
      const config = read();
      if (!config) return undefined;
      const allowedTools = [
        ...(config.mcpServers.figma
          ? [...FIGMA_READ_TOOLS, ...(write ? FIGMA_WRITE_TOOLS : [])].map(
              (name) => `mcp__figma__${name}`,
            )
          : []),
        ...config.pinterestReadTools.map((name) => `mcp__pinterest__${name}`),
      ];
      const dir = join(directory, 'automations', 'connections');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // This is a local, credential-bearing file, never a repo artifact or a phone response.
      const configPath = join(dir, `${runId}.json`);
      writeFileSync(
        configPath,
        JSON.stringify({ mcpServers: config.mcpServers }),
        { mode: 0o600 },
      );
      return { configPath, allowedTools };
    },
  };
}
