# Deck designer and automations

Open the clock-arrow button at the top left of **Dashboard**, or **Settings → Automations**. Activity remains in the avatar menu.
The paired computer owns the jobs, results and schedules. The app caches reviewed
results by account; Claude Code and Codex use the same records through MCP.

## First setup

1. Install a daemon and mobile build containing this feature. Existing installations
   advertise support; an older computer is shown as needing an update.
2. On the Mac that runs Lucidity, run `lucidity setup-design`. It opens the official
   Codex MCP OAuth login for Figma and saves the explicit connection in
   `~/.lucidity/design-mcp.json`. Use the Codex provider for this connection. It does
   not copy Figma credentials into the repo or transfer credentials from a different
   app's Figma connector. A Full seat and edit access to the selected file are needed.
3. In Automations, choose **Create automation → UI designer**. Add a product brief and
   Figma Design file URL; a full Pinterest board URL and project repository are optional.
   Save the automation paused. The UI designer is available to everyone; the Lucidity
   Deck designer is our own saved configuration, not a job added to every account. Choose the provider/model, maximum directions, time limit, tool-call
   limit, schedule and timezone. Limits bound the run; they are not a guaranteed dollar cap.
4. Choose **Study taste**. Review the proposed `taste.md` and `design.md`, request
   changes if needed, and save accepted guidance to the project or automation. Saving compares the current
   guidance with the run's snapshot to avoid overwriting later edits. Review and commit
   these files so new coding worktrees receive them.
5. Choose **Run now**. Review the directions in the run detail and open their native
   Figma nodes. Preview images appear when the provider returns an accessible image URL;
   the Figma links remain the authoritative design artifact.
6. Turn on the schedule when the first run is useful. Closing the app or terminal
   does not stop it; the computer and daemon must remain running and connected.

## Review and implementation

Feedback creates a new linked revision and preserves earlier results. Choosing a
direction approves that proposal. **Implement selected design** creates a separate
coding worktree, uses the run's saved brief and feedback, runs the coding workflow,
and requests a draft PR. It does not merge or publish. Review the resulting summary,
branch and PR; code must be released before a new card appears in Card Studio.

The design runner has read-only local context and explicitly scoped external design
tools. Implementation uses the coding agent's normal auto permission policy. Actions
requiring interactive approval cannot be silently approved by an unattended job;
the agent reports the remaining work for a follow-up coding session.

Lasting preferences are saved with the automation, or as repo guidance when a project is selected; individual design feedback remains
with the run. For a lasting change, revise a taste run, review its updated draft,
and save it. Existing repo guidance is supplied on every run, independently of the
provider's conversation memory.

## CLI and Code chat

Run `lucidity setup-mcp` to connect Claude Code or Codex to the paired Lucidity MCP
entry. It exposes `get_automations`, `get_automation_run` and `manage_automation`.
The installed clients must be restarted/reconnected to discover newly added tools.
Code chat supplies these tools directly. Ask Lucid exposes them when its separate **Automations**
capability is enabled. Enable it under **Automations → Create from chat**, or in computer settings; this restarts Lucid. Both CLI clients can manage a job regardless of which provider
executes it. A local MCP client needs the daemon on that same computer to be running.

Examples:

- “Create a paused Deck designer for this repo using [board] and [Figma file].”
- “Study my taste, then show the guidance draft.”
- “Run the Deck designer every Sunday at 10:00 Asia/Kolkata.”
- “Show my scheduled jobs and any failures.”
- “Read design run [ID]. Revise B using A's colours.”
- “Pause the designer for two weeks.”
- “Implement the approved direction from run [ID].”

Scripts can use `lucidity automations list`, `lucidity automations get <run-id>`,
or `lucidity automations command <json-file>`. The command JSON follows
`AutomationCommandSchema` in `packages/shared/src/automations.ts`.

## Connections

Public Pinterest boards use a bounded RSS sample of up to 25 recent pins. The
collector attempts every distinct available image in that sample, with per-image
and aggregate download bounds. This path needs no Pinterest OAuth login, CLI or MCP server.
It is a sample, not a complete board export. Private boards, unavailable feeds or
broader access need a suitable authenticated integration. This version accepts
explicitly selected read tools from a configured Pinterest MCP server; it does not
include a built-in Pinterest OAuth connection or board-reorganization workflow.
Pinterest's API uses [OAuth and scoped access](https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/).

Before generation, the designer studies available images in batches of six without
access to the existing app or external tools. It records specific materials,
colours, typography, composition, data displays and controls, then groups distinct
visual families. Each observation retains its source URL and image hash. Private
per-job memory under `~/.lucidity/automations/learning/` avoids reanalyzing unchanged
images; new/changed images are studied automatically. Interrupted runs retain
completed study batches. Explicit user preferences remain separate from inferred
evidence, and inference never rewrites project guidance on its own.

Generation receives the learned evidence and representative images from multiple
families. A separate read-only turn fetches proposal screenshots and critiques
reference fidelity and usability. It can trigger one targeted repair followed by
another review. The same time/tool budget covers the entire loop. The run saves
coverage, observations, visual families and critique results; a failed or interrupted
review preserves already-created proposal links. This is an agent review, not a
guarantee of aesthetic quality or a substitute for the owner's design approval.

For exact visual art direction, keep selected reference images on a separate page
in the destination Figma file and include their node links in the brief or revision
feedback. Generation, critique and repair all receive the latest owner feedback;
changed scope and explicitly selected images take precedence over the older brief
and inferred board families. The reviewer is instructed to inspect those images
as well as the proposals. It may cite owner-supplied Figma references that are not
part of the public Pinterest sample. A rejected proposal stays rejected even if
an earlier automated check passed.

Connection configuration is local to the computer. Both stdio and HTTP transports
are supported. Example structure (never commit real credentials):

```json
{
  "mcpServers": {
    "figma": { "type": "http", "url": "https://mcp.figma.com/mcp" }
  },
  "pinterestReadTools": []
}
```

To use Pinterest MCP, add a server named `pinterest` and explicitly enumerate its
read tool names in `pinterestReadTools`. Only those tools are granted to the designer.
To use Claude for design execution, configure a connection it can authenticate:
the Agent SDK does not start an interactive OAuth flow during a job. An authenticated
stdio bridge or HTTP `headers` with an OAuth access token is supported; token refresh
must be handled by that connection. Codex setup uses its stored native OAuth login.

The app reports whether a connection is configured. A run verifies actual access;
missing/expired auth is a failed run, never a successful blank design.

Inspect exported screenshots as well as node metadata. A font can be listed as
available yet render blank in this environment. A run-specific revision can request
a verified working font for the concept preview, clearly label the substitution,
and retain native typography as an implementation requirement. This does not change
permanent taste guidance or imply that the original font has been fixed.

## Schedule and recovery

Schedules and run snapshots live under `~/.lucidity/automations/`, written atomically
by the daemon. Loopback HTTP requires the local bearer token; the phone uses the
existing authenticated room. Observer devices can read history but cannot mutate it.

The first startup imports the last 30 daily JSONL history files. Daily
briefing, weekly review, journal extraction, procurement reminders and recovery-log
cleanup appear alongside your custom automations. System maintenance is collapsed in the hub. Their original schedules are migrated.
Changes in Automations apply live. Changing the corresponding legacy computer
settings and restarting updates those built-ins deliberately.

Runs never overlap within one job. A scheduled occurrence is saved before execution.
After a restart, unfinished runs are marked interrupted. Missed occurrences are
recorded as skipped, or coalesced into one catch-up run if configured. There is no
automatic retry of external writes. Cancellation preserves any Figma work already
created. Run now works while a schedule is paused. The computer's global scheduled
work switch pauses proactive jobs; recovery-log cleanup remains maintenance.

Hourly schedules align to the selected timezone's clock and support intervals of
1, 2, 3, 4, 6, 8 or 12 hours. Daylight-saving changes follow that timezone.

The app retains the most recent 100 viewed runs per account. The full history stays
on the computer and is available through pagination. Push notification delivery is
separate; opening Automations refreshes results without depending on a notification.

## Validation boundary

Tests cover persisted scheduling, restart recovery, review transitions, authentication,
room transport, bounded reference parsing, and MCP mapping without paid inference.
The first real design run requires the owner's destination and local Figma login, plus access to any selected reference board.
Do not claim a live Pinterest-to-Figma run or physical-device acceptance until observed.
