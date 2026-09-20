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

The initial general-feature validation used the isolated `automations-5ff504a` preview package under `~/.lucidity/previews/`; the learning follow-up below records the current preview. Prior launch settings and the CLI wrapper are backed up under `~/.lucidity/backups/automations-20260920/`. The published npm installation remains present. The owner's existing Codex Figma OAuth login is reused via local design connection configuration; no credentials are in the repo. Existing Claude Code and Codex MCP connections now point at the preview server, preserving their account and notes access. Both real client configurations successfully list all three automation tools and read the same paused test job; new sessions are needed to discover the tools. Client settings were backed up in the same local backup folder.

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

Validation for this follow-up: 32 automation/shared tests and 7 MCP/computer-room integration tests pass; package builds, daemon/mobile type checks, modified UI lint and skill validation pass. The first automatic-learning trial, `01a0bf44-da70-77ee-9033-ba2512778033`, independently studied 24 available images but failed before drawing because its grouping exceeded the eight-family schema limit. Validated observations survived. The prompt now specifies that bound and one automatic format/evidence repair is allowed; a regression test verifies that repair does not repeat image analysis. The read-only visual reviewer explicitly requests inline screenshots.

The Mac Mini now runs the isolated `automations-learning-v2-20260920` preview. Trial `01a0bf51-abed-7165-8dc3-6054e0050ab7` reused all 24 observations from the 25-pin feed and grouped eight distinct visual families before drawing. It completed in about 12 minutes with status `needs_review` and a passing independent screenshot critique. The resulting [Violet instrument](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=575-174) is a native editable Figma proposal with dark Glance/Act faces, violet-blue illumination, a 25/5 segmented session plan and illuminated Start controls. Root screenshot inspection verifies the finished page. A fresh real MCP read confirms the result, learning evidence and critique are persisted. This establishes end-to-end proposal generation and review for this bounded trial, not owner design approval or production acceptance. The job remains paused/manual with no next run. Alternate themes and secondary states are explicitly deferred; Inter remains a preview substitute. No card implementation or release was triggered.

Future ideas are recorded under the ongoing Deck parent: **#453** Studio authoring workspace with pin-based art direction, **#454** swipe/pairwise visual feedback, **#455** community submissions with owner/security review. The current learning correction is **#456**. Existing Card Studio gallery and the GitHub card remain complete; these future ideas do not reopen them.

## Owner rejection and LifeOS exploration — 20 September 2026

The owner rejected Violet instrument despite its automated pass. That earlier acceptance only established pipeline completion, not aesthetic success. The run is archived with the rejection preserved. The owner supplied three exact reference images, suggested a HabitKit-like hobby contribution graph, and gave the designer freedom to explore all LifeOS topics.

A revision-path bug omitted run feedback from the independent critique and repair prompts. Both now receive it, prioritize the latest owner scope and selected references, and distinguish automated checks from owner approval. A regression test covers changed topics and rejection reaching generation, critique and repair. Owner-provided reference nodes in the selected Figma file can be cited alongside public-board evidence. The app label now says “Automated visual check.”

The exact reference images are preserved on Figma page `581:166`, nodes `581:168`, `581:169`, `581:170`, and in ignored local reference files. The Mac Mini runs isolated preview `automations-lifeos-20260920`. Linked revision `01a0bf6e-e1e2-7536-9915-9e17b4435be3` completed in about 16 minutes with status `needs_review`. [Small things, well kept](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=584-167) contains three editable 354 × 472 primary faces: a guitar practice heatmap, a portrait-led relationship reminder and a delivery arrival/status card. The independent reviewer inspected all three exact owner references, the comparison board and each card; its check passed. Root verified the final screenshot, and a fresh MCP read confirms the saved result and archived parent rejection. Owner aesthetic approval is still pending. Act faces, secondary states and alternate themes are deferred; the photograph is a credited study placeholder and all data is illustrative. Six focused designer tests, package rebuild and the modified UI lint pass for this correction. Recurrence remains paused/manual with no next run; no app implementation or release occurred.


## Habit contribution cards and edit back — 20 September 2026

The owner approved the three LifeOS concepts, then requested habit contribution
cards with simple creation and an automatically assigned graph colour. After
liking the resulting card bodies, the owner requested the existing Deck footer
(capsule action, separate flip and circled Info), an editable back and optional
manual colour selection. These confirmed rules are in `docs/taste.md` and
`docs/design.md`.

Final run `01a0bff4-9b0e-7238-aad1-2f1a4f14fd40` saved
[A little, often — finalised footer revision](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=615-215)
with three 354 × 472 Glance faces and a matching habit editor. The host's separate
screenshot review passed with eight inspected proposal/detail/reference nodes;
a fresh paired MCP read confirmed `needs_review`, no error, and the manual,
disabled job with no next run. Root inspected the final screenshot. The owner then approved the footer/edit
revision; paired MCP confirms `approved` with direction A selected. No habit
implementation or release occurred.

The trial exposed two reporting problems, now fixed and regression-tested:
reviews can inspect more frames than there are design directions, and design
workers must return their result while the host saves the independent critique.
Extra screenshot evidence is validated and retained separately from the original
proposal-root field so existing mobile clients remain able to read the result.
The two failed attempts remain in history, acknowledged after the successful
finalisation. Nine focused tests, shared/daemon builds and formatting checks
pass. The existing local preview has the tested fixes with backups; published
npm and the mobile release were not changed. Details and original image copies
are in ignored `docs.local/deck-designer/habit-refinement-2026-09-20.md`.
