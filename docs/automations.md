# Automations

The Dashboard clock-arrow button opens Automations. It highlights results needing review and failed/interrupted runs. Activity remains in the avatar menu with its unread indicator. Automations is also available in Settings.

This is a general feature for users with a paired computer. It does not create a personal Deck designer for everyone. Jobs, history and credentials belong to that computer; the app caches results by account. Jobs run while the computer is awake and connected, even with the app closed.

## Create and review

1. Choose **Create automation**, then describe an idea or choose Daily briefing, Weekly plan, Notes review, or UI designer.
2. Set the instructions, sources, output, timezone and schedule. General agent jobs read selected sources and save a report; requested changes to tasks, notes or external services are proposals. Notes requires a connected folder; project files require an available repository. UI designer produces Figma proposals and requires its own connection.
3. Review the setup and **Save & try once**, or **Save paused**. UI designer trials study taste; **Run now** generates designs after reviewing guidance.
4. Review the saved result, request a revision, and refine the instructions. Enable the schedule from the automation page when ready. Manual jobs run only when requested.
5. Return to **Needs attention** or **History**. Mark reviewed clears attention while preserving the original result or failure status. Running jobs can be cancelled. Built-in jobs remain inspectable; journal extraction and log cleanup are under System maintenance.

Schedules support daily, weekdays, weekly and 1/2/3/4/6/8/12-hour intervals, with an IANA timezone. Missed runs skip by default; optional catch-up runs once. A job never overlaps itself. Provider/time/tool limits are saved per automation; these limits are not dollar budgets.

## Chat, MCP and the optional skill

Lucid chat has a separate **Automations** capability, independent of Tasks and Memory. Enable it in the hub's **Create from chat** section or computer settings. Changing chat capabilities restarts Lucid. Code chat supplies the automation tools directly.

On the paired computer, `lucidity setup-mcp` connects Claude Code and Codex. Reconnect the client after updating. Three tools share the app's records:

- `get_automations`: jobs, schedules, connection configuration and paginated history.
- `get_automation_run`: a complete saved result, source snapshot and feedback.
- `manage_automation`: create/edit, schedule, enable/pause, run/cancel, review/revise and acknowledge.

Ask: “Create a paused weekday briefing from my tasks at 09:00 Asia/Kolkata. Try it once and show the result.” Or: “Show my automations and explain any failures.” The tool response supplies the actual saved IDs; a started run still needs its result checked.

The optional [lucidity-automations skill](../apps/daemon/skills/lucidity-automations/SKILL.md) teaches this workflow. This repo exposes it through `.agents/skills` and `.claude/skills`. Other projects can run `lucidity automations install-skill both` from their root (or choose `claude` / `codex`). Installation refuses to replace a customized skill. Tools also work without the skill; it adds no execution privileges.

CLI scripts can use `lucidity automations list`, `get <run-id>`, or `command <json-file>`. OS crontabs and client-specific scheduled tasks are separate and do not appear here.

## UI designer

See [UI designer setup and review](deck-designer.md). Product dimensions and style come from the user's brief and saved guidance. A repository is optional; without it, taste/design guidance stays in the job. With one selected, guidance is read from `docs/taste.md` and `docs/design.md`, and an approved design can be handed to a coding agent on an isolated branch for a draft PR. Design runs never merge or deploy.

## Storage and transport

The daemon owns `~/.lucidity/automations/`. The mobile app uses its authenticated room; MCP and CLI use authenticated loopback HTTP. Observers may read history but must control the computer to change jobs. No automation source credentials are saved in the repo or sent to the phone.

This first version saves results in the hub; it does not add a push notification for every custom result. It uses the paired computer, not a hosted/cloud worker. General workflows are reports/research; additional write integrations need dedicated execution policies before they can be scheduled.
