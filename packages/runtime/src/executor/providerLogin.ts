import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { claudeSubscriptionEnv } from './claudeAgent.js';

/** Resolve the same native runtime shipped with the SDK, never a different global CLI. */
export function claudeLoginBinary() {
  const require = createRequire(import.meta.url);
  const sdk = createRequire(require.resolve('@anthropic-ai/claude-agent-sdk'));
  const platform = process.platform;
  const name = `@anthropic-ai/claude-agent-sdk-${platform}-${process.arch}`;
  return join(dirname(sdk.resolve(`${name}/package.json`)), process.platform === 'win32' ? 'claude.exe' : 'claude');
}

export function isolatedClaudeEnv(directory?: string): NodeJS.ProcessEnv {
  const env = claudeSubscriptionEnv();
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  delete env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR;
  if (directory !== undefined) env.CLAUDE_CONFIG_DIR = directory;
  return env;
}
