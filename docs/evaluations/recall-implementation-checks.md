# Recall implementation checks — 29 October 2026

Implementation receipts for LUCI-530 through LUCI-536. Local changes only: no daemon deployment, phone release, branch push or history rewrite.

## Automated checks

- 62 passing daemon checks: recall index and source revisions, storage/restart/deletion, memory and forgetting, project/vault/journal adapters, timeline generation and workspace history. The later project-search forgetting regression also passed independently.
- 106 passing transport/tool checks: room sockets, local chat authentication, MCP stdio recall and memory, private context, provider handoff and shared-surface isolation. An initial run hit host `EADDRNOTAVAIL`; the native preview had filled the ephemeral port range with Metro connections. After terminating the fixture, the full affected selection passed.
- 79 passing runtime checks: Claude and Codex session reuse/isolation plus bounded context and provider switches.
- 73 passing mobile checks: source links, memory account/computer scope, Markdown routing and room transport.
- 35 passing Code-turn/briefing/workflow/context checks: fresh memory on resume, stable provider binding, and regenerated briefing memory after an older collection checkpoint.
- Builds passed for shared, runtime, notes, MCP server and daemon; mobile TypeScript passed. No API source was changed. An attempted API build was unavailable because this checkout's API dependencies lack `@types/node`; it is not counted as a passing check.

Counts refer to individual test selections, with some overlap; do not add them into a unique suite total. The live [provider-answer evaluation](recall-provider-evaluation.md) has separate quality findings. The [semantic evaluation](recall-semantic-decision.md) is complete; production embeddings remain deferred.

## Native checks

The isolated `apps/mobile/scripts/worktree-overview-preview` entry mounts production components with synthetic evidence inside a native stack. iOS 26.5 simulator checks passed in light and dark appearance, including largest accessibility text:

- Timeline topics and decisions open their exact original messages; unavailable, changed and legacy-source states are explicit.
- Generic recall sources show paginated text and changed-revision notices.
- Memory correction, earlier versions, forget cancellation and confirmed forgetting work.

Saved evidence includes [dark memory controls](../assets/ui/2026-10-29/memory-controls-dark.png), [light memory controls](../assets/ui/2026-10-29/memory-controls-light.png), and the earlier timeline-source captures in the same directory. Successful native result bundles remain under `.context/`; simulator text size was restored after testing. These fixtures do not establish full authenticated route behavior on a physical phone.

### Existing iPad follow-up

On 29 October, the existing **iPad Pro 13-inch (M5), iOS 26.5** (`0EAD49CE-A319-4DD9-B0B3-A6237FB27971`) passed `testSourceLinks`, `testRecallSource` and `testMemoryControls` at its original `large` text size in both appearances: three tests, zero failures, 110.053 seconds. A separate run also passed the strengthened history-content assertion. [Inspected iPad memory capture](../assets/ui/2026-10-29/ipad-memory-controls-dark.png). Raw results are `.context/ipad-recall-normal.xcresult` and the memory-controls case in `.context/ipad-memory-create-normal.xcresult`.

The installed development app (build 2399) was used with a temporary `-RCT_jsLocation` argument. No simulator was created or erased and no app was installed, uninstalled or reset. The app data-container identity and original `large` text setting were verified unchanged. Memory changes in this fixture affect only synthetic React state; secure storage and the room client are mocked.

The added memory-creation test first exposed an empty-input selector mismatch: iOS appends the placeholder to the accessibility label. Its selector was corrected. An initial retry was interrupted by a separate Activity Preview using the same iPad; that interrupted result is not a pass. After the device became available, creation passed at normal text size in both appearances (`.context/ipad-memory-create-normal-3.xcresult`). The full four-test recall selection then passed at `accessibility-extra-extra-extra-large`: **four tests, zero failures, 159.645 seconds**, including new-memory form validation, keyboard entry and saving (`.context/ipad-recall-largest.xcresult`). Inspected captures show the [created memory in dark appearance](../assets/ui/2026-10-29/ipad-memory-created-largest-dark.png) and the [full original message in light appearance](../assets/ui/2026-10-29/ipad-original-message-largest-light.png). Text size was restored to `large` and the preview app stopped. The earlier iPhone results remain historical evidence; the deleted iPhone simulators were not recreated.

Android native verification remains open. The existing AVD repeatedly hung/produced system ANRs. A separate clean AVD could not allocate its minimum data partition with the current free disk space. Automatic approval review rejected both copying old emulator images/keys (possible private session data) and deleting generated test artifacts (possible review evidence). No existing AVD data was copied or wiped. Approval was requested only for specific generated-file cleanup so a clean SDK-based emulator can be used; successful captures and results are retained.

Continuation check: a full cold boot eventually reached `sys.boot_completed=1` with four cores/4 GB RAM, but Pixel Launcher and System UI both reported ANRs before the fixture could open. The saved boot state was also unusable. Disabling the Play Store feature did not lower this installed image's requested 7,372.8 MB allocation. Host free space fell to about 3.3 GB, so the previously proposed ~450 MB scratch cleanup would no longer suffice. No preference change succeeded and no private preference contents were printed. The failed emulator was stopped. Resume native acceptance with a healthy Android device or enough disk space for a clean AVD; do not count a compiled Android bundle as an interaction test.

## Coverage and operating limits

- Code originals and source-linked timelines are indexed locally, including archived worktrees still accessible to the configured repository allowlist. Cleared history is removed from recall; older imports lacking original text cannot acquire invented provenance.
- Ask can retrieve this shared evidence, but its own historical chat archive is not indexed. External provider history is not imported.
- Repository scope and project scope are explicit IDs. Repository names do not silently associate chat history with a same-named project. Live project reads and personal notes/journal have separate tools and coverage notices.
- Recall is a bounded initial selection plus further tools. Project candidates paginate in groups of 100; one relevant comment per selected task is included initially. Other milestones/comments remain available through list/read tools.
- Structured memory is local SQLite with one-time legacy import, a generated personal export, optimistic revisions and mutation receipts. It has no cross-computer synchronization. Pairing-credential rotation currently makes the previous corpus unavailable instead of transferring ownership.
- Forgotten sourced facts suppress their original conversation in recall and timelines conservatively, including paraphrases. Original data and previously supplied provider context remain; start a fresh chat after forgetting. Unknown-provenance imports support exact-fact suppression only.

These limitations are also described in the README and returned source coverage. Shared-message analysis, proactive monitoring and implicit personal-to-project sharing were not enabled.
