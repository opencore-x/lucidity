---
name: lucidity-automations
description: Set up and troubleshoot Lucidity automations. Use for incoming webhook alerts, recurring jobs on a paired computer, run history, briefings, notes review, research, and UI design jobs.
---

# Lucidity automations

Use Lucidity's `get_automations`, `get_automation_run`, and `manage_automation` MCP tools. They operate on the same jobs shown in the app's Automations screen. This skill supplies a workflow; it does not add permissions or start a separate scheduler.

## Incoming webhook alerts

Use `list_webhook_automations` and `manage_webhook_automation` for an account-owned alert that runs on Lucidity’s server, including while the paired computer is offline. List rules first. Create a paused rule with a name, the provider’s exact JSON `type`, a fixed Activity message and optional push. The sender must support Standard Webhooks or Svix HMAC signatures.

Give the user the callback URL and tell them to add it at their provider. Have them enter the provider’s signing secret in the rule under **Automations → Webhook automations** in the Lucidity app. Keep the secret out of chat, tool arguments and files. Then ask them to send a matching signed test from the provider. Use the list tool to check `verifiedAt`. On authorization, update `enabled` to `true`. Setup tests while paused create no alert. Use `lastDeliveryAt` to verify that a live event created an Activity entry. It does not confirm device delivery.

For Clerk account creation, select `user.created` in the relevant instance’s Webhooks settings and set the message to something like “New Lucidity signup.” Account creation through Clerk’s dashboard or API also emits that event. Use a fixed message without personal data.

## Establish the job

1. Read `get_automations`. Identify the computer, existing jobs, supported sources, connection configuration, and any relevant failures. Reuse the intended job instead of creating a duplicate. Connection flags indicate configuration, not verified authentication.
2. Turn the user's idea into a concise name and instructions describing the goal, sources, and useful output. Ask only for missing details that affect execution: source/destination links, project when needed, or schedule/timezone. Honor decisions and authorization already provided.
3. Choose the workflow:
   - `agent`: read selected `tasks`, `journal`, `notes`, `repository`, or `web` sources and save a Markdown result. Templates are `custom`, `daily-briefing`, `weekly-plan`, `notes-review`. Notes needs a connected folder; repository needs an available `repoId`. This workflow proposes changes; it cannot apply external writes.
   - `ui-designer`: create reviewable native Figma proposals from a product brief and destination `figmaUrl`. `pinterestUrl` and `repoId` are optional. Derive product rules from the brief and saved guidance; do not assume Lucidity cards, dimensions, or a particular aesthetic for other users.
4. Save using `manage_automation` with `action=save`. New drafts use `enabled=false`; use `frequency=manual` when no recurring schedule was requested. Include an IANA timezone. Supported schedules: manual, daily, weekdays, weekly, or intervals of 1/2/3/4/6/8/12 hours. Explain that jobs run on the named computer while it is awake and connected. `catchUp=skip` is the default; `once` coalesces missed work into one run.

Minimal general input (inside `command: {action: "save", input: ...}`):

```json
{
  "workflow": "agent",
  "template": "daily-briefing",
  "name": "Morning priorities",
  "brief": "Review my tasks and prepare a concise morning plan with source task links. Propose changes without modifying tasks.",
  "sources": ["tasks"],
  "reviewRequired": true,
  "enabled": false,
  "schedule": {"frequency": "daily", "time": "09:00", "timezone": "Asia/Kolkata"}
}
```

Use the user's timezone rather than copying the example. Save provider/model and sensible `timeoutMinutes` / `maxToolCalls` limits. These bounds are not guaranteed spending caps.

## Computer readings, scripts and end dates

Save the `agent` job first, then call `manage_automation` with `action=plan`. `data` takes `connection` (internet drop history, with daemon restarts, server restarts and sleep kept apart), `disk` and `daemon` (daemon and worker status). `script` takes `runtime` (`node`, `shell` or `python`), `source` and `timeoutSeconds`; use one only for what the readings do not cover, and print a flat JSON object on the last line so runs can be compared. `maxRuns` or `until` ends the series with a verdict.

“Check my internet for 3 days, then give me a verdict” is one job: daily at the chosen time, no sources, then `{"data": ["connection"], "maxRuns": 3}`.

`triggers` start a run when something happens, for a job that need not have a schedule (use `manual`): `disk-below` (`gigabytes`), `connection-down` (`minutes`; it runs once the computer is back online), `release` (`repository` as `owner/name`, a published GitHub release) and `task-overdue` (optional `projectId`; what was already overdue at approval is ignored). Each has `cooldownMinutes`, and one event starts one run.

`actions` are the only changes a run may make, each listed once with its target and a per-run `limit`: `create-task` (`projectId`, null for Inbox), `add-note` (`folder` in Notes), `draft-email` (`folder`, `to`; saves a note with a mail link and never sends) and `draft-pr` (`repoId`, `folder`; opens a draft and never merges). The run's model only proposes; Lucidity checks and carries it out. Merging, publishing and sending are not automation actions.

`chat` posts each result into a Code conversation (`repoId`, optional `workerId`) without starting a turn there. Leave it for the user to choose in the app unless they named the chat.

A `plan` call replaces the whole plan. Readings, scripts, triggers, actions and chat do not run until the user approves them in Lucidity Build under Automations. No tool can approve them, and any change to them, the sources or the brief asks again. Save the job, say what needs approval, and stop there.

## Trial, review, and schedule

- `run` starts asynchronously and returns a durable run ID. Inspect `get_automation_run` until it finishes, using bounded polling. Report **started** while it is running; report success only from the completed record.
- The UI designer automatically studies available Pinterest images in small vision batches before generation. It keeps per-image observations in private per-job memory, reuses unchanged image analysis, and groups distinct visual families. `referenceStudy` reports the current feed coverage, observations and source links. Inferred visual evidence is used automatically; it is not a claim that the user approved every property in every pin. Explicit preferences and product rules take precedence. A public feed is a bounded recent sample, never proof that the whole board was studied.
- `stage=taste` additionally proposes human-readable guidance without writing designs. Review drafts and use `save-guidance` when the user accepts them. This saves explicit project/automation guidance; the automatic reference-memory step does not depend on manually accepting a taste draft. Guidance is saved in the job, or `docs/taste.md` and `docs/design.md` when a repo is selected. Repo guidance should be reviewed and committed for other worktrees to receive it.
- `stage=design` creates Figma proposals, then a separate read-only reviewer inspects screenshots against learned references and the brief. One bounded repair and re-review are allowed. Inspect `critiques` along with node links and the saved summary. A failed review stays failed and retains created artifacts. `revise` records user feedback and starts a linked revision; previous output remains available.
- General reports and failures can be `acknowledge`d to clear attention while preserving their status/history. Do not hide a failure by calling it completed.
- Enable the agreed recurring schedule with `enable`. Do not require a second confirmation if the user already authorized it. Pause with `enabled=false`, or `enabled=true` plus a future `pausedUntil` for a temporary pause.
- A design `review` approval requires a real `directionId`. `implement` additionally needs a selected repository and creates a dedicated coding branch, requesting a draft PR. Only do this when implementation is in the user's scope. Design approval alone does not authorize merging or deployment.

## Recover and explain

Read saved jobs/runs after an uncertain mutation before retrying. Runs cannot overlap within one job. Restarts mark unfinished work interrupted, and cancellation preserves existing external edits. Inspect those edits before repeating a write.

If tools are absent, run `lucidity setup-mcp` on the computer, then reconnect the coding client. The daemon must be running locally for these MCP tools. Lucid's companion chat needs the separate **Automations** capability; task access alone does not grant it. Code chat supplies the tools directly. Figma setup for Codex is `lucidity setup-design`; other authenticated transports are configured locally, never by committing credentials.

CLI fallback: `lucidity automations list`, `get <run-id>`, or `command <json-file>` use the same service. An OS crontab, GitHub workflow, or client-local scheduled task is not a Lucidity automation and will not appear in the app.

Finish with the saved name/ID, actual result or blocker, schedule state and next run, and where to review it. Never claim a job exists, a source was read, or a design was created without tool evidence.
