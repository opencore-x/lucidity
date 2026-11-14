# Lucidity product skills

Lucidity supplies three portable skills. They teach workflows around the existing
tools; they do not add an orchestrator, scheduler or permissions.

| Skill | Applies to | Does not apply to |
| --- | --- | --- |
| `lucidity` | Tasks, Notes, recall, attachments and worktree lifecycle | Ordinary code edits just because Lucidity hosts the chat |
| `lucidity-task-handoff` | User-authorized contact or delegation to another Code agent | Automatically splitting every task into agents |
| `lucidity-automations` | Creating, trying and managing recurring work | One-off Code handoffs |

Canonical files live in `apps/daemon/skills`. This repository links them from
`.agents/skills` for Codex and `.claude/skills` for Claude Code. Both providers use
their native discovery and relevance matching. Only metadata is initially
advertised; bodies load when selected. This is supported by the official
[Codex skill guide](https://learn.chatgpt.com/docs/build-skills) and
[Claude Code skill guide](https://code.claude.com/docs/en/skills).

For another project, run the following from that project's directory with a
Lucidity package containing these skills:

```sh
lucidity skills install both
```

Use `codex` or `claude` instead of `both` for one client. The command installs
project-local copies of all three skills without needing a running daemon or
credentials. Identical copies are reused. Customized copies stop installation
before any new file is created; review and update them explicitly. Interrupted
partial installs can be retried. New files are not written through symlinked
destination directories; existing identical repository links remain intact.
The older `lucidity automations install-skill` still installs only its own skill.

Skill installation does not connect tools. Use the existing `lucidity setup-mcp`
flow for an external client that needs Lucidity tools. A connected Code session
already has its permitted tools. No skill body is injected into every Code turn
and no dynamic context fetch runs merely because the skill is installed.

Before expanding orchestration, trial a useful bounded task through the existing
message and await tools. Record the task/base, receipt, exact checks and measured
costs, including coordinator work. Reuse suitable agents. Worktree creation,
dispatch, provider execution and acceptance are separate states. Preserve the
existing distinction between requested, resolved and runtime-confirmed settings.

For skill changes, validate frontmatter, inspect native discovery and exercise
installation from built package resources without a source checkout. Review at
least these routing cases without performing the hypothetical operations:

- Save research to Lucidity Notes: `lucidity`.
- Ask another agent to review a patch: `lucidity-task-handoff`.
- Fix a CSS typo in this checkout: neither of those skills solely for that edit.
- Schedule a weekday research brief: `lucidity-automations`.
- Archive a named worktree: `lucidity`, with live identity and receipt checks.

Also inspect missing-tool, uncertain-send and failed/partial-result behavior.
Static routing review is not proof of reliable automatic selection by every
provider. One successful handoff is not proof of savings: use matched tasks and
quality checks to compare alternatives, separate cached input from ordinary
input, and report unobserved usage rather than treating it as zero.
