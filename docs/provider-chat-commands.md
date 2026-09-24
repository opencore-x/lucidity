# Conversation commands

In an existing Ask Lucid or coding conversation, choose **+ → Commands** or type
a command and tap Send. The catalog follows the conversation's provider even
when the default provider changes. Send commands after the active response has
finished; offline, unavailable, or unsupported commands stay editable as drafts.

| Provider | Commands exposed in Lucidity                                           |
| -------- | ---------------------------------------------------------------------- |
| Codex    | `/compact`                                                             |
| Claude   | `/compact`, `/clear`, `/context`, `/usage`, when advertised by the SDK |

Claude's `/compact` accepts optional summarization instructions. Codex's compact
operation accepts no arguments. `/clear` asks for confirmation, keeps the visible
transcript, and records the SDK's new session ID for subsequent messages.

Command discovery uses the additive `commands` computer feature and request/reply
kind. Update the daemon and mobile JavaScript together. The relay also permits
observers to read the catalog; they still cannot execute commands. These changes
do not require a new native mobile build.

The coding harness passes commands without the normal coding-workflow prefix and
does not snapshot or commit resulting file changes. Provider adapters reject
unsupported commands before sending an inference prompt, and commands cannot be
injected through steering.

Codex calls `thread/compact/start`, then waits for the matching turn's completion;
the RPC acknowledgement is not completion. Claude uses `supportedCommands()` and
dispatches a canonical slash command on the resumed query, retaining local-command
output, compaction boundaries, and context resets. Discovery does not send an
inference prompt. Terminal UI commands and other SDK commands whose lifecycle
Lucidity does not yet handle are excluded.

References: [Codex app-server compaction](https://developers.openai.com/codex/app-server#trigger-thread-compaction)
and [Claude SDK commands](https://code.claude.com/docs/en/agent-sdk/slash-commands).
