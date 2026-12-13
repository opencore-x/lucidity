# @lucidity/mcp-server

MCP server for managing Lucidity tasks, projects, milestones, comments, and local
markdown notes from Codex, Claude Code, Claude Desktop, and other MCP clients.
The same server runs over stdio for every client; each client needs its own registration.

## Installation

The server is included in the public `@opencorelabs/lucidity` package. Most users
should follow the [package guide](../../npm/README.md). The internal workspace
package `@lucidity/mcp-server` is not published separately.

### Build from source or configure a custom client

### 1. Get an API key

In the Lucidity app: **Settings > API Key > Generate**. Reuse an existing key when
adding another client: generating a new key revokes the previous one.

### 2. Build the server and its workspace dependencies

Run from the repository root after installing dependencies with `pnpm install`:

```bash
pnpm exec turbo run build --filter=@lucidity/mcp-server...
```

The server depends on `@lucidity/notes` and `@lucidity/runtime`, which also need
their compiled output. This workspace package is not published separately. A global link is
optional; the commands below use an absolute entry path and the current Node
executable so they also work when a desktop client starts outside the repository.

### 3. Register with your client

Run the following commands from the repository root, replacing the API key.

#### Codex

```bash
codex mcp add lucidity \
  --env LUCIDITY_API_KEY=luc_your_api_key_here \
  --env LUCIDITY_API_URL=https://api.lucidity.build \
  -- "$(node -p 'process.execPath')" "$PWD/packages/mcp-server/dist/index.js"
```

Codex stores this registration in `~/.codex/config.toml` (or your configured
`CODEX_HOME`). Local desktop, CLI, and IDE clients on the same Codex host share
it. Claude's `~/.claude.json` and `.mcp.json` entries do not register this server
with Codex.

For manual configuration, add this to your personal Codex `config.toml`, using
the paths printed by `node -p 'process.execPath'` and your repository location:

```toml
[mcp_servers.lucidity]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/lucidity/packages/mcp-server/dist/index.js"]

[mcp_servers.lucidity.env]
LUCIDITY_API_KEY = "luc_your_api_key_here"
LUCIDITY_API_URL = "https://api.lucidity.build"
# Optional local notes:
# LUCIDITY_NOTES_PATH = "/absolute/path/to/notes"
```

Keep the API key in personal configuration, outside version control. If you
already supply it in the environment that launches Codex, you can instead set
`env_vars = ["LUCIDITY_API_KEY"]` in `[mcp_servers.lucidity]` and omit the key from
the `env` table. Desktop clients must actually inherit that environment variable.

Restart the client/server after adding it, then check `/mcp` in Codex CLI and ask
it to call `get_task_stats`. `codex mcp list` checks registration; a successful
tool call verifies both server startup and API authentication.

See the [official Codex MCP documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
for project configuration, tool allowlists, and timeouts. Codex supports this
server's stdio transport and initialization instructions; no HTTP transport or
Codex-specific tool schemas are required for local use.

#### Claude Code

```bash
claude mcp add lucidity \
  --scope user \
  -e LUCIDITY_API_KEY=luc_your_api_key_here \
  -e LUCIDITY_API_URL=https://api.lucidity.build \
  -- "$(node -p 'process.execPath')" "$PWD/packages/mcp-server/dist/index.js"
```

`--scope user` makes it available across projects. Restart Claude Code after
registration. For local development, set `LUCIDITY_API_URL=http://localhost:3001`.

#### Claude Desktop

Add an entry to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "lucidity": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/lucidity/packages/mcp-server/dist/index.js"],
      "env": {
        "LUCIDITY_API_KEY": "luc_your_api_key_here",
        "LUCIDITY_API_URL": "https://api.lucidity.build"
      }
    }
  }
}
```

Merge this entry with any existing servers, then restart Claude Desktop.

## Optional local storage

- `LUCIDITY_NOTES_PATH`: a markdown vault directory, enabling note operations.
  Without it, note tools return an explicit configuration error; API tools still work.
- `LUCIDITY_VAULT_PATH`: Lucid's memory directory, enabling `read_memory`,
  `remember`, and `forget`. These access `MEMORY.md` and share it with the daemon
  if configured to the same directory. Omit this to leave memory tools unavailable.

Use absolute paths (a leading `~/` is also supported). `LUCIDITY_API_KEY` is
required at startup. `LUCIDITY_API_URL` defaults to `https://api.lucidity.build`.

## Daemon integration

`apps/daemon/src/mcp/config.ts` generates private MCP configuration for Lucid's
internal provider executors. The Claude and Codex adapters apply the corresponding
tool restrictions. This module does not install the server in external clients;
that is a separate setup operation. Registering an external client does not
change the daemon's model provider or capability settings.

Interactive coding sessions expose all registered Lucidity tools, including tasks,
projects and automations. The daemon passes the configured notes path and, when
memory is enabled, its memory vault. Companion chat still uses its capability
settings; background jobs retain their own tool scopes. Updating this wiring
requires restarting the updated daemon and starting or resuming a coding session.

## Uninstalling

Remove the registration from the relevant client:

```bash
codex mcp remove lucidity
# Or, for Claude Code:
claude mcp remove lucidity --scope user
```

If you previously linked `lucidity-mcp` globally, run `pnpm unlink --global`
from `packages/mcp-server` to remove that optional link.

## Tools

- **Tasks:** `get_task` `list_tasks` `create_task` `update_task` `complete_task` `delete_task` `mark_task_reviewed`
- **Projects:** `list_projects` `create_project` `update_project`
- **Milestones:** `list_milestones` `create_milestone` `update_milestone` `delete_milestone` `merge_milestones` `get_milestone_progress`
- **Comments:** `list_comments` `create_comment` `delete_comment`
- **Queries:** `get_today` `get_week` `search` `get_task_stats` `get_unreviewed_tasks`
- **Notes:** `list_notes` `read_note` `search_notes` `write_note` `edit_note` `note_history` `undo_note`. `read_note` takes a heading or line range; writes take an `expectedRevision` and keep previous versions in `~/.lucidity/note-history` (`LUCIDITY_NOTE_HISTORY_DIR` moves it).
- **Journal:** `search_journal` `read_journal_day` — search spoken entries across all dates, then read a matching day. Searches use corrected transcripts and return local journal dates, excerpts, and `nextOffset` for pagination.
- **Memory (opt-in):** `read_memory` `remember` `forget`

Tools advertise MCP annotations for reads, writes, destructive operations, and
access limited to the configured Lucidity account and local vaults. These are
client guidance; the API and local vault checks still enforce access.
`complete_task` toggles state, so repeating it can
undo a completion or advance a recurring task again. `create_comment.source`
uses the legacy API value `claude` for AI-authored comments from any client,
including Codex. Set `agent_provider` to `claude` or `codex` when known;
otherwise recognized Claude/Codex MCP client names supply it automatically for AI
comments. Generic hosts remain unknown unless the caller supplies the provider.
Human comments never carry provider attribution. The API stores this as optional
`agentProvider`; old comments remain unknown because their legacy source is ambiguous.

See [/docs/mcp-server.md](../../docs/mcp-server.md) for architecture and auth design.
