# Automatic MCP setup for Claude Code and Codex

The local setup page can add Lucidity's tools to independent Claude Code and
Codex sessions. Users approve their computer once and choose which apps to
connect; they do not generate or paste another API key. This is separate from
the daemon's existing internal MCP wiring.

## User flow

1. Install `@opencorelabs/lucidity@0.3.0` or newer and run `lucidity setup`.
2. Sign in at `lucidity.my` and approve the computer, then choose an authenticated
   provider for Lucidity's own AI work.
3. Continue to **Switch on**. Setup adds Lucidity to every Claude Code and Codex
   install it finds, with no question asked, and the **Lucidity in your AI apps** row
   ticks once they are added. Having both a Claude subscription and a ChatGPT/Codex
   subscription is supported; each client keeps its own login and account.
4. Open a new session in that app and accept any tool permissions it requests. To
   remove Lucidity from one, run `claude mcp remove --scope user lucidity` or
   `codex mcp remove lucidity`.

For a computer that is already configured, `lucidity setup` opens the app choices
without pairing again, changing daemon preferences, or starting another daemon.
The terminal equivalent is:

```sh
lucidity setup-mcp                # connect all detected supported clients
lucidity setup-mcp claude         # Claude Code only
lucidity setup-mcp codex          # Codex only
lucidity setup-mcp claude codex    # both explicitly
```

An existing legacy Lucidity API key also works. The MCP server does not require
the daemon to remain running or an additional provider login. The selected AI
client still handles its own sign-in, subscription and tool permissions.

## Configuration and credentials

The official, package-pinned Claude Code and Codex CLIs write their own supported
user configuration using `mcp add`. Claude Code uses user scope. Codex uses its
shared user configuration, which is also used by its app and IDE integration.
The setup respects `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. Detection looks for an
existing client configuration or its command on PATH; it does not install clients.
Open a client once after installing it if detection reports it missing.

Client settings contain an absolute Node executable, Lucidity's installed
`dist/mcp/paired.js` entry, and the path to the saved Lucidity connection. The key
is read locally when that MCP server starts; it is never copied into Claude/Codex
settings, command arguments, setup HTML, or results. The saved API origin is used
together with its credential, ignoring inherited Lucidity API environment values.
A credential change takes effect when the client starts a new MCP server.
Revoking that computer credential also revokes API access through this connection.

Task/project/comment tools use the existing API authorization. This connection
does not expose the daemon's local vault or notes: inherited vault/notes variables
are cleared. It does not change client tool-approval policies.

## Recovery and scope

- Already identical entries are kept without a write. Unrelated settings and
  servers remain in place; the native CLI handles its configuration format.
  Codex's CLI can normalize TOML formatting and comments when adding a server.
- A different or disabled server named `lucidity` is reported as a conflict and
  left untouched. Review it in the client's MCP settings. If intentionally
  replacing it, remove that entry there and rerun setup. Project-specific entries
  can override the user entry; inspect `/mcp` in the affected project/session.
- Malformed or unreadable configuration produces a per-client error without
  echoing raw configuration or CLI error output. Another client's successful
  setup remains usable. A client failure does not undo account pairing.
- Missing clients are skipped by the default terminal command. Explicitly chosen
  missing/conflicting/failed clients produce a nonzero exit status.
- Run setup again after moving the Lucidity installation or changing its Node
  executable. An old entry at another path is treated as a conflict to preserve
  intentional custom settings.
- This covers Claude Code and Codex's shared local configuration. Claude Desktop's
  separate configuration, cloud/web clients, and signed installers remain separate
  work. The 0.3.0 package also includes the MCP tool metadata from PR #321.

## Validation

Regression tests use the actual pinned official CLIs with temporary configurations:
new registration, existing settings, repeat runs, conflicts/disabled
entries, malformed files, missing clients, concurrent setup, credential rotation,
and local-server origin/token/approval checks. Browser validation uses fixture
account/provider responses, with real local setup and real client registration.
No provider inference or real account approval is implied by those fixtures.

The npm installation smoke suite additionally starts the exact saved MCP command,
lists tools, calls the task API against an authenticated loopback fixture, rotates
the saved credential, and verifies inherited credentials/local vault access are
not used. These checks run in both global and local package installations on
Windows, macOS and Linux in package CI.

Configuration references:
[Claude Code MCP](https://code.claude.com/docs/en/mcp) and
[Codex MCP](https://developers.openai.com/codex/mcp/).
