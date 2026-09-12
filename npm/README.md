# Lucidity

Lucidity's local personal agent, CLI, and MCP server. Manage tasks, projects,
milestones, comments, and local markdown notes from an MCP client, or run Lucid
on your machine for scheduled briefings and interactive chat.

## Install

Requires Node.js 22 or newer.

```sh
npm install -g @opencorelabs/lucidity
lucidity --help
```

The package includes the CLI, daemon, MCP server, and their internal libraries.
It also provides the `lucidity-daemon` and `lucidity-mcp` commands.

## MCP server

After connecting your account with `lucidity setup`, select **Use Lucidity in
Claude Code** and/or **Use Lucidity in Codex** to add the tools automatically.
For an already configured computer, run `lucidity setup` again for the app choices,
or run `lucidity setup-mcp` to connect detected clients. No token copying is needed.
Open a new client session afterward and approve any tool permissions it requests.
See [automatic setup and recovery](https://github.com/opencore-x/lucidity/blob/main/docs/automatic-client-mcp.md).

### Manual setup for other MCP clients

Generate an API key in the Lucidity app under **Settings → API Key**. Configure
your MCP client to launch `lucidity mcp` with that key in `LUCIDITY_API_KEY`.
For clients using JSON configuration:

```json
{
  "mcpServers": {
    "lucidity": {
      "command": "npx",
      "args": ["-y", "@opencorelabs/lucidity", "mcp"],
      "env": {
        "LUCIDITY_API_KEY": "luc_your_api_key_here",
        "LUCIDITY_API_URL": "https://api.lucidity.my"
      }
    }
  }
}
```

Optional environment variables:

- `LUCIDITY_NOTES_PATH`: an absolute path to your markdown notes directory.
- `LUCIDITY_VAULT_PATH`: an absolute path to Lucid's memory directory.

The MCP server itself does not require Claude Code. Keep credentials in your
personal client configuration rather than your repository.

## Connect a computer

A computer is optional. The phone can manage tasks, projects, collaboration, and
journal storage without it. Connecting this agent adds AI conversations and any
local capabilities you explicitly enable.

The package installs exact Claude Agent SDK and Codex runtime versions, including
the native binaries for your operating system. Do not omit optional dependencies.
A separate global provider CLI is only needed to establish or refresh its login;
it does not choose the runtime used by Lucidity.

Authenticate the provider you intend to use on the same computer/account:

- Claude: sign in with Claude Code using a supported Claude subscription.
- Codex: run `codex login` using ChatGPT authentication.

On Windows, install Git for Windows (including Git Bash) for Claude and local
coding tools. The initial Windows pilot runs the agent in a terminal; automatic
background installation, `status`, and `uninstall` currently support macOS only.
Closing the terminal or sleeping the computer makes its AI features unavailable.
Core mobile data remains available through the hosted API.

Create `.lucidity/config.json` inside your user home folder. On Windows this is
`%USERPROFILE%\.lucidity\config.json`; on macOS it is `~/.lucidity/config.json`.
Obtain your own API key from Lucidity's Settings → API Key and keep it private.
For a Codex pilot:

```json
{
  "apiKey": "luc_your_api_key_here",
  "apiUrl": "https://api.lucidity.my",
  "chatProvider": "codex",
  "codeProvider": "codex",
  "delivery": "stdout",
  "reflect": false,
  "weeklyReview": false
}
```

Use `"claude"` for both provider fields if you authenticated Claude instead. Model
selection stays within the chosen provider; Lucidity does not fall back to API
billing or automatically switch providers. Provider subscription allowance still
applies, including scheduled work such as the daily briefing.

On macOS, restrict the config file with `chmod 600 ~/.lucidity/config.json`.
On Windows, keep it in your private user profile rather than a shared folder.
Run the agent in a terminal:

```sh
lucidity --deliver stdout
```

Open **Connect a computer** on the phone signed into the same Lucidity account.
It should display this computer and the selected provider's health. Use Ctrl+C to
stop the foreground agent. Restart it manually after changing a setting that
requires a service restart.

On macOS, `lucidity install` registers and starts a background agent at login.
Use `lucidity status`, `lucidity chat`, and `lucidity uninstall` to manage it.
See the [daemon guide](https://github.com/opencore-x/lucidity/tree/main/apps/daemon)
for permissions, schedules, repositories, and provider configuration.

## Source and license

[Source repository](https://github.com/opencore-x/lucidity). The agent and bundled
Lucidity libraries are distributed under AGPL-3.0. Source is included with the
package; third-party dependencies retain their own licenses.

## Building a release

From the repository root, install workspace dependencies and run:

```sh
npm run pack:npm
npm run verify:npm
npm run verify:npm -- --local
```

This builds the agent and its workspace dependencies, vendors the internal
libraries as local file dependencies with a private Zod 3 copy for MCP, writes the publishable archive to `dist/npm/`, and verifies the CLI
and MCP server from isolated global and local installations. Publish that
archive with `npm publish dist/npm/opencorelabs-lucidity-0.2.0.tgz --access public`.
The private workspace packages do not need separate npm publications.

The package workflow globally and locally installs the same archive on Windows, macOS, and Linux using
Node.js 22. It verifies CLI/imports, platform-specific provider binaries (and absence
of foreign-platform binaries), Codex
app-server initialization, and both MCP entry points without running inference.
This is distinct from authenticated physical-device acceptance.
