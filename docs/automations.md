# Automations

The Dashboard clock-arrow button opens Automations. It highlights results needing review and failed/interrupted runs. Activity remains in the avatar menu with its unread indicator. Automations is also available in Settings.

Scheduled and manual jobs use a paired computer. Their settings, history and credentials belong to that computer, and the app caches results by account. Jobs run while the computer is awake and connected, even with the app closed. Incoming webhook rules run on the Lucidity API.

## Create and review

1. Choose **Create automation**, then describe an idea or choose Daily briefing, Weekly plan, Notes review, or UI designer.
2. Set the instructions, sources, output, timezone and schedule. General agent jobs read selected sources and save a report; requested changes to tasks, notes or external services are proposals. Notes requires a connected folder; project files require an available repository. UI designer produces Figma proposals and requires its own connection.
3. Review the setup and **Save & try once**, or **Save paused**. UI designer trials study taste; **Run now** generates designs after reviewing guidance.
4. Review the saved result, request a revision, and refine the instructions. Enable the schedule from the automation page when ready. Manual jobs run only when requested.
5. Return to **Needs attention** or **History**. Mark reviewed clears attention while preserving the original result or failure status. Running jobs can be cancelled. Built-in jobs remain inspectable; journal extraction and log cleanup are under System maintenance.

Schedules support daily, weekdays, weekly, monthly (day 1 to 28) and 1/2/3/4/6/8/12-hour intervals, with an IANA timezone. Missed runs skip by default; optional catch-up runs once. A job never overlaps itself. Provider/time/tool limits are saved per automation; these limits are not dollar budgets.

## Computer readings, scripts and end dates

A custom automation can also carry a plan: readings the computer takes about itself (internet connection history, disk space, daemon and worker status), a script, and an end. Agents draft the plan with `manage_automation` `action=plan`. Lucidity counts the readings, stores them with each run and compares runs, and the model only explains them. With `maxRuns` or `until`, the last run adds a verdict and turns the automation off. Trials and failed runs do not count towards the series.

Readings and scripts run only after the owner approves them in Lucidity Build: open Automations, select the row, check what it will read and run, and approve. The approval is a hash of the script, readings, sources, repository and instructions, so changing any of them asks again. The app posts it to `/api/automation-approvals`, which accepts only a signed-in app, and the computer collects it from there. Approving therefore needs an API that has that route.

Scripts (`node`, `shell` or `python`; no shell on Windows) get a minimal environment with no Lucidity key or provider token, a fixed folder, a time limit and a 64 KB output limit. This is not a sandbox: a script runs as the owner and can read their files, use the network and run installed tools. A process with that access could also edit the daemon's local database.

The daemon keeps up to 35 days of connection events. Time it did not record, or cannot explain, is reported as unknown rather than counted as a drop or as healthy.

## Triggers, approved actions and posting to a chat

A plan can also start an automation on an event, let it change a few named things, and post its result in a Code chat. All three need the same approval as readings and scripts, and adding or changing any of them asks again. An existing approval stays valid as long as nothing about what it allows has changed.

Triggers work beside the schedule, or replace it when the schedule is manual. There are four:

- `disk-below`: free space falls under a number of gigabytes. It fires again only after space has recovered to 105% of the limit.
- `connection-down`: an outage longer than some minutes, from the daemon's connection history. It can only be noticed locally and the run needs AI and the API, so it runs once the computer is back online and the result says so.
- `release`: a GitHub release is published in one repository (drafts and prereleases don't count). The daemon reads it with `gh api repos/OWNER/NAME/releases` every 5 minutes, using your `gh` sign-in.
- `task-overdue`: a task from the API's today list passes its due date, optionally in one project. It is checked every 10 minutes. Subtasks are not watched.

Each trigger has a cooldown. What has been seen is saved, so a restart does not fire it again, and nothing that happened before the approval or while the automation was off counts. Releases and overdue tasks that already existed are taken as the starting point. A trigger that cannot be checked says why on the automation.

There are four actions: create a task, add a note, save an email draft as a note, and open a draft pull request. The plan lists each one with its project, notes folder or repository and at most five per run. The model only returns a proposal. The daemon checks it against the approved plan and does the work itself, so the model never gets a write tool. Email is never sent. A pull request is always a draft, only adds or replaces files under the approved folder, is built without touching your checkout, and is never merged. Opening it runs whatever CI the repository runs for pull requests. Sending, merging and publishing are not actions.

Each run records what it did, with links. Retrying a run uses the same IDs, so it cannot create a second task, note or pull request, and an action with the same title is skipped for 24 hours. **Run now** performs the approved actions too.

To post results in a chat, open Automations on Desktop, select the automation (or its chat button) and pick a repository or worktree under **Post results in**. The post is labelled with the automation's name. It is not your message or an approval and does not start a turn. If the chat is in the middle of a turn, the result waits and is posted when the turn ends, including after a daemon restart. It is dropped if the approval changed, or the chat was archived, removed or cleared in the meantime. A dropped result stays in Automations. The Lucid chat and the Ask chat cannot be picked.

A daemon older than this keeps the plan but does not list or run the automation until it is updated. The relay and API have to accept the new plan fields, so this needs an API release.

## Chat, MCP and the optional skill

Lucid chat has a separate **Automations** capability, independent of Tasks and Memory. Enable it in the hub's **Create from chat** section or computer settings. Changing chat capabilities restarts Lucid. Code chat supplies the automation tools directly.

On the paired computer, `lucidity setup-mcp` connects Claude Code and Codex. Reconnect the client after updating. Three tools share the app's records:

- `get_automations`: jobs, schedules, connection configuration and paginated history.
- `get_automation_run`: a complete saved result, source snapshot and feedback.
- `manage_automation`: create/edit, schedule, enable/pause, run/cancel, review/revise and acknowledge.

Ask: “Create a paused weekday briefing from my tasks at 09:00 Asia/Kolkata. Try it once and show the result.” Or: “Show my automations and explain any failures.” The tool response supplies the actual saved IDs; a started run still needs its result checked.

The optional [lucidity-automations skill](../apps/daemon/skills/lucidity-automations/SKILL.md) teaches this workflow. This repo exposes it through `.agents/skills` and `.claude/skills`. Other projects can run `lucidity automations install-skill both` from their root (or choose `claude` / `codex`). Installation refuses to replace a customized skill. Tools also work without the skill; it adds no execution privileges.

CLI scripts can use `lucidity automations list`, `get <run-id>`, or `command <json-file>`. OS crontabs and client-specific scheduled tasks are separate and do not appear here.

## Incoming webhook alerts

Ask an agent to create a webhook automation with an exact event type and a message, for example “When Clerk sends `user.created`, add ‘New Lucidity signup’ to my Activity.” The agent uses `list_webhook_automations` and `manage_webhook_automation` and gives you the callback URL. The rule is personal and starts paused.

1. Add the callback URL to your provider and subscribe to the matching event. The sender must use Standard Webhooks or Svix signatures and send a JSON object with a `type` field.
2. Open **Automations → Webhook automations**, select the rule, and enter the signing secret. Send a matching test from your provider and check its status in the app or with your agent.
3. Enable the verified rule. Each matching delivery adds a private Activity entry. Turn on push in the rule if you also want device alerts. The latest Activity delivery time appears on the rule.

The server stores the signing secret encrypted and a hash of each matched delivery ID for deduplication. It discards the event payload and uses your saved message in Activity. Push shows a generic alert. Replacing the signing secret or changing the event filter pauses the rule for a fresh test. The paired computer can be offline.

The API needs a stable `WEBHOOK_AUTOMATION_ENCRYPTION_KEY` (32 random bytes encoded as base64). Push uses the existing `REMINDER_PUSH_ENABLED` worker and registered devices. Apply the webhook automation database migration before deploying the API.

## UI designer

See [UI designer setup and review](deck-designer.md). Product dimensions and style come from the user's brief and saved guidance. A repository is optional; without it, taste/design guidance stays in the job. With one selected, guidance is read from `docs/taste.md` and `docs/design.md`, and an approved design can be handed to a coding agent on an isolated branch for a draft PR. Design runs never merge or deploy.

## Storage and transport

The daemon owns `~/.lucidity/automations/`. The mobile app uses its authenticated room; MCP and CLI use authenticated loopback HTTP. Observers may read history but must control the computer to change jobs. No automation source credentials are saved in the repo or sent to the phone.

This first version saves results in the hub; it does not add a push notification for every custom result. It uses the paired computer, not a hosted/cloud worker. General workflows are reports/research, plus the four approved actions above; other write integrations need dedicated execution policies before they can be scheduled.

## Restarting accepted briefings

The built-in Daily briefing now keeps a versioned step journal. It collects context,
then saves generation, the briefing artifact, board publication, notification delivery,
reflection and memory progress separately. Completed generation is reused after a
restart. The same run ID remains visible in History, with completed steps, recovery
attempts, possible extra model cost and any uncertain effect. The session artifact
uses that run ID and is saved before notification delivery.

Accepted work resumes independently of missed-occurrence catch-up. A paused or
disabled job, or the computer's scheduled-work switch, holds recovery until enabled.
Cancellation is persisted before aborting work and survives restart. Other built-in
and custom jobs keep their existing interruption behavior until explicitly migrated.

Production jobs, runs, occurrence claims and workflow steps share
`~/.lucidity/turns/runtime.sqlite`. Schedule advancement and run creation commit in
one transaction. Existing `~/.lucidity/automations/jobs.json` and `runs/*.json` are
imported once, preserving settings and history; original files remain untouched.
After migration, the SQLite database is authoritative. Back up its WAL together with
the database while the daemon is running, or stop the daemon before copying it.

### Adding another workflow

1. Opt in the exact job through `AutomationService.resumable` and pass its accepted
   run ID and cancellation signal into `SavedWorkflow`. Keep one scheduler and the
   existing `AutomationStore.admit` transaction.
2. Save a JSON-serializable context/input snapshot as the first step. Use stable step
   keys and version the workflow before changing the meaning of saved values. Never
   persist API credentials in a snapshot.
3. Wrap each operation with `workflow.step(key, policy, action)`. `retry` permits at
   most three attempts across recoveries. Use it for reads, tool-less generation,
   or writes with a verified idempotency/receipt contract. A completed step returns
   its saved value without invoking the action. Repeated generation reports possible
   additional cost, since the lost attempt's bill may not be available.
4. Use `effect` for operations without that contract. A saved start without completion
   is uncertain and interrupts recovery. Notification delivery has no deduplication
   contract, so it cannot be blindly repeated. The briefing file uses a stable path
   and exact-content check; a changed file fails safely. Board publication replaces
   its dated value without regressing a newer board. Memory merges current facts
   synchronously, and a missing write receipt leaves the update uncertain.
5. Keep the normal service completion path as the authoritative result. Check
   cancellation before steps and honor the signal in any model/tool operation.
   Publish only the public progress metadata to the phone, not private step inputs.

`workflowCrash.test.ts` kills real child processes before and after each running and
completed journal commit. Store tests kill between schedule advancement and run
creation and after admission. Regression tests also cover one artifact after uncertain
delivery, concurrent occurrence claims, cancellation, pauses, storage failures,
incompatible versions and preservation of newer memory facts. The Pi Durable pilot
remains independent of this production contract.
