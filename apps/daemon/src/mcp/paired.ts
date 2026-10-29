import { pairedMcpEnvironment } from './pairedConfig.js';

// A dedicated stdio entry, independent of the running daemon and AI subscription.
// Both arguments and client config contain only the path to the saved connection.
try {
  const [flag, configPath, ...extra] = process.argv.slice(2);
  if (flag !== '--config' || !configPath || extra.length) {
    throw new Error('Run lucidity setup-mcp to configure this MCP connection.');
  }
  Object.assign(process.env, pairedMcpEnvironment(configPath));
  process.env.LUCIDITY_DAEMON_CONFIG_PATH = configPath;
  // Connecting task tools does not also grant access to local notes or memory.
  delete process.env.LUCIDITY_NOTES_PATH;
  delete process.env.LUCIDITY_VAULT_PATH;
  delete process.env.LUCIDITY_RECALL_CONFIG_PATH;
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : 'Lucidity connection is unavailable.',
  );
  process.exit(1);
}
await import('@lucidity/mcp-server');
