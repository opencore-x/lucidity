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

The local Mac Mini runs the isolated `automations-5ff504a` preview package under `~/.lucidity/previews/`; prior launch settings and the CLI wrapper are backed up under `~/.lucidity/backups/automations-20260920/`. The published npm installation remains present. The owner's existing Codex Figma OAuth login is reused via local design connection configuration; no credentials are in the repo. Existing Claude Code and Codex MCP connections now point at the preview server, preserving their account and notes access. Both real client configurations successfully list all three automation tools and read the same paused test job; new sessions are needed to discover the tools. Client settings were backed up in the same local backup folder.

A personal **Lucidity Deck designer** is registered through the real MCP tools, paused with a manual schedule. Its successful taste trial studied six images from a 25-pin public Pinterest sample and three screenshots from the owner's Figma file, then saved complete guidance drafts for review. Drafts were not adopted as permanent taste. An earlier trial was cancelled after correcting stale aspect-ratio guidance.

The first Figma proposal trial failed because SF Pro rendered blank despite being listed as available; the agent removed its incomplete proposals and left a verified blocker note. A linked revision used Inter as an explicitly labeled preview substitute and created two editable 354 × 472 directions, **Quiet progress** and **Focus field**, with light/dark and Glance/Act faces. Independent screenshot and metadata checks confirm those artifacts exist and render. Quiet progress also has empty/loading/error/success states. The revision reached its 60-tool-call limit before returning the structured result: it correctly remains **failed**, with the Figma work preserved. This verifies external reads/writes and budget enforcement, but does **not** establish a successful end-to-end design run. The job remains paused/manual; guidance and designs were not approved or implemented. A successful bounded design result remains follow-up acceptance work before enabling a recurring schedule.

The existing weekly review ran and completed during the test, confirming that the local scheduler is active. The final preview was activated only after all automation runs finished, and an authenticated history read passed after restart.

Physical-device visual review remains outstanding. The production API and mobile app have not been released from this branch. Current GitHub checks reported account payment/spending restrictions before any jobs started; local passing checks do not establish hosted CI or cross-platform package acceptance.

## Automatic visual learning follow-up — 20 September 2026

The owner rejected the first proposals as too close to the existing app and clarified that the designer should learn the reference styles itself. Confirmed feedback is in `docs/taste.md`; it does not substitute for the following implementation:

- Attempt every distinct available image in the recent 25-pin public feed, with bounded downloads and explicit coverage. No whole-board access claim.
- Analyze images in batches of six, with no tools or existing-app context. Cache validated source-linked observations by job, board and image hash; study only new/changed images on later runs.
- Group separate visual families instead of averaging them into one neutral treatment. Use this inferred evidence automatically while keeping explicit user preferences and product rules separate.
- Supply representative images and learned observations to generation. A separate read-only turn fetches proposal screenshots, critiques reference fidelity/usability, and can trigger one targeted repair and re-review. Preserve artifacts if review fails.
- Expose learning coverage, observations, families and critique history in run detail and MCP results. The same bounded time/tool budget covers every phase.

Validation for this follow-up: 31 automation/shared tests and 7 MCP/computer-room integration tests pass; package builds, daemon/mobile type checks, modified UI lint and skill validation pass. An isolated `automations-learning-20260920` package is installed locally. The new one-direction live trial is `01a0bf44-da70-77ee-9033-ba2512778033`; it has independently studied 24 available images and is still running. Record its actual result before claiming successful visual acceptance. Recurrence remains paused/manual.

Future ideas are recorded under the ongoing Deck parent: **#453** Studio authoring workspace with pin-based art direction, **#454** swipe/pairwise visual feedback, **#455** community submissions with owner/security review. The current learning correction is **#456**. Existing Card Studio gallery and the GitHub card remain complete; these future ideas do not reopen them.
