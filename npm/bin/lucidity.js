#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);

if (args.includes('--version') || args.includes('-v')) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
} else if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
  console.log(`Lucidity — local personal agent and MCP server

Usage: lucidity [command] [options]

Commands:
  setup                       Open guided computer setup in your browser
  setup-mcp [claude] [codex]   Connect Lucidity tools to your AI apps
  mcp                         Run the MCP server over stdio
  install                     Install and start the macOS background agent
  uninstall                   Remove the macOS background agent
  status                      Show the macOS background agent's status
  chat                        Chat with the running agent

Options:
  --run-now <job>              Run briefing, weekly-review, or extraction once
  --deliver <macos|stdout>     Override delivery for a one-off job
  -h, --help                  Show this help
  -v, --version               Show the package version

With no command, run the agent in the foreground.
Agent configuration: ~/.lucidity/config.json
MCP configuration: LUCIDITY_API_KEY and optional LUCIDITY_API_URL
Setup: https://github.com/opencore-x/lucidity/tree/main/npm`);
} else if (args[0] === 'mcp') {
  await import('./mcp.js');
} else {
  await import('../dist/index.js');
}
