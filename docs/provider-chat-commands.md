# Conversation commands

In an existing Ask Lucid or coding conversation, choose **+ → Commands** or type
a command and tap Send. Typing `/` opens live suggestions with descriptions and
argument hints. Keep typing to filter names or aliases; tapping a suggestion fills
the draft without submitting it. The catalog follows the conversation's provider even
when the default provider changes. Send commands after the active response has
finished; offline, unavailable, or unsupported commands stay editable as drafts.

| Provider | Commands exposed in Lucidity                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| Codex    | `/compact`, `/new` (alias `/clear`), `/status`, `/rename`; coding workspaces also offer `/review` and `/skills` |
| Claude   | SDK-discovered built-ins, bundled skills, project/user commands, plugin skills and MCP prompts                  |

Claude's catalog is discovered with the conversation workspace's settings and MCP
scope. Namespaced commands and SDK aliases are supported, and arguments are passed
through to the SDK, including commands without a published argument hint. Claude's
`/compact` accepts optional summarization instructions. Codex's compact
operation accepts no arguments. Codex uses explicit app-server operations for its controls; it
does not pass terminal commands to the model. `/review` reviews uncommitted changes
by default, or accepts custom review instructions. `/skills` lists enabled workspace
skills, and `/status` reports model, effort, workspace and account usage windows.
`/rename` updates the provider thread title. `/new` and its `/clear` alias ask for
confirmation and keep the visible transcript. Codex records a durable reset marker
until the next message creates a persisted provider thread; status checks preserve
that marker. Rename becomes available after that first message. Claude's `/clear`
records the SDK's new session ID immediately.

Command discovery uses the additive `commands` computer feature and request/reply
kind. Update the daemon and mobile JavaScript together. The relay also permits
observers to read the catalog; they still cannot execute commands. These changes
do not require a new native mobile build.

The coding harness passes commands without the normal coding-workflow prefix and
retains change tracking and recovery snapshots for commands that invoke coding
skills. Conversation maintenance commands do not create code results. In-place
skills still receive the coding workflow as system instructions. Provider adapters reject
unsupported commands before sending an inference prompt, and commands cannot be
injected through steering.

Codex calls `thread/compact/start`, then waits for the matching turn's completion;
the RPC acknowledgement is not completion. Claude uses `supportedCommands()` and
dispatches a canonical slash command on the resumed query, retaining local-command
output, compaction boundaries, and context resets. Discovery does not send an
inference prompt. The SDK omits terminal-only commands. Lucidity additionally excludes internal
server workflow launchers and process settings (`model`, `effort`, `config`, `fast`,
`autocompact`, `mcp`) that would be overridden when the next query starts. Model and
effort remain available through the composer picker. Adding a new ordinary Claude
SDK command requires no client-specific entry. Discovery never creates a worktree
or accepts filesystem paths from the phone.

References: [Codex app-server compaction](https://developers.openai.com/codex/app-server#trigger-thread-compaction)
and [Claude SDK commands](https://code.claude.com/docs/en/agent-sdk/slash-commands).
