# Automations implementation checkpoint

Authorized 20 September 2026: general Automations on the Dashboard, shared app/chat/MCP jobs, an optional creation skill, and a personal Deck designer as a test configuration. Existing Card Studio and the GitHub card remain complete.

Draft PR: https://github.com/opencore-x/lucidity/pull/351. The general feature is reviewed in `/private/tmp/lucidity-automations-hub` on `feat/automations-hub`, based on the original `feat/deck-designer-automations` PR. Concurrent speech work and the owner's release/handoff/vault edits remain in the original checkout and are excluded from this PR.

## Implemented

- Dashboard clock-arrow entry with an attention indicator; Activity returns to the avatar menu. Settings keeps its Automations entry.
- General hub with attention, running jobs, schedules, history and collapsed system maintenance. Creation uses a custom brief or a briefing, weekly plan, notes review or UI designer template. Drafts start paused, with a trial and review step before enabling a schedule.
- Bounded general agent runs read selected tasks, journal, notes, project files or web sources and save reports. Source availability and provider tool access are enforced separately from prompt instructions. General jobs cannot manage their own schedules or write through the task/notes MCP tools.
- UI designer accepts any product brief, optional Pinterest board and optional repository, and a Figma destination. Guidance lives in the job or in project `docs/taste.md` / `docs/design.md`. Lucidity's test guidance preserves the current 3:4 portrait Deck.
- Persistent jobs, manual/daily/weekday/weekly/interval schedules, missed-run policy, cancellation, restart recovery, immutable run inputs and linked revisions. Acknowledging an error clears attention without changing its failure status. Editing preserves a temporary pause.
- Authenticated room and local HTTP service, three MCP tools, CLI commands, and a portable `lucidity-automations` skill shipped in the npm package. Chat has a separate Automations capability; task access does not implicitly grant it.

## Validation

223 targeted tests pass across contracts, schedules, runners, provider policies, guidance storage, coding/worktree behavior and mobile cache/transport. Another 25 integration tests pass across real MCP stdio clients, authenticated local HTTP and room transport, including general automation creation through the MCP schema. Shared/runtime/MCP/daemon builds and mobile/API type checks pass. The new automation UI passes lint without warnings. Offline iOS JavaScript export succeeds. The skill validator passes, and a clean preview npm install resolves the packaged skill.

The local Mac Mini runs an isolated preview package under `~/.lucidity/previews/`; prior launch settings and the CLI wrapper are backed up under `~/.lucidity/backups/automations-20260920/`. The published npm installation remains present. The owner's existing Codex Figma OAuth login is reused via local design connection configuration; no credentials are in the repo.

A personal **Lucidity Deck designer** is registered through the real MCP tools, paused with a manual schedule. Its successful taste trial studied six images from a 25-pin public Pinterest sample and three screenshots from the owner's Figma file, then saved complete guidance drafts for review. Drafts were not adopted as permanent taste. An earlier trial was cancelled after correcting stale aspect-ratio guidance.

The Figma proposal trial is in progress; record its actual result before claiming write acceptance. Physical-device visual review remains outstanding. The production API and mobile app have not been released from this branch. Existing GitHub checks reported account payment/spending restrictions before any jobs started; local passing checks do not establish hosted CI or cross-platform package acceptance.
