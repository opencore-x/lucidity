# Deck designer and automations

Authorized 20 September 2026. Implement the agreed workflow: repo guidance, Pinterest references, editable Figma proposals, durable review history, scheduled jobs, and an explicit implementation handoff. Phone and CLI use the daemon as the single owner of runs and schedules.

Existing Card Studio and GitHub card are complete. This work adds design exploration and automation management, not a replacement gallery or runtime for arbitrary generated UI.

Implementation branch: `feat/deck-designer-automations`. Existing edits to release/handoff/vault documents belong to the user and must be preserved.

Architecture: shared validated contracts; atomic local job/run store; daemon scheduler and bounded provider runs; authenticated local HTTP and room transport; MCP tools for CLI/chat; account-scoped mobile cache and review screens. Native Figma/Pinterest connections are explicit and separate from task/memory tools. Designs remain proposals until selected for implementation. Scheduled runs do not merge or deploy code.

Pending setup input: user's Pinterest board and Figma destination links. No live design job is enabled until its source, destination, and provider connection are configured.

Implemented: persistent jobs and run history (including legacy job import); timezone schedules, pause/resume, missed-run policy and restart recovery; Pinterest samples and explicit Figma MCP connections; taste drafts with conflict-checked repo saving; proposals, feedback, revisions and approved implementation worktrees; mobile setup/review screens; authenticated HTTP/room and CLI/MCP access.

Validation on 20 September 2026: 219 targeted tests passed across shared contracts, scheduler/storage, reference parsing, design and implementation limits, both provider adapters, coding/worktree regressions, mobile transport/cache, MCP stdio and authenticated room/gateway integration. Shared, runtime and MCP packages build; daemon, API and mobile type checks pass; new mobile UI lint passes. An offline iOS JavaScript export also succeeds. The MCP journal integration fixture was updated to answer the existing journal-storage lookup before testing hosted search.

Release boundary: this branch has not been merged, deployed, installed on a device, or used for a paid inference run. No Figma credentials or live schedule have been created. Physical-device review and the first authenticated Pinterest-to-Figma run remain acceptance checks after setup. See `docs/deck-designer.md` for the exact setup and review workflow.
