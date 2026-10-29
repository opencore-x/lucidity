# Recall implementation checks — 29 October 2026

Implementation receipts for LUCI-530 through LUCI-536. The original checks below preceded PR preparation. No daemon deployment or phone release was performed.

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

### Android follow-up

Earlier attempts were blocked by emulator ANRs and insufficient free space. Automatic review rejected copying existing emulator images/keys and deleting generated evidence; neither action was performed. Once the host had about 9.8 GB free, the separate SDK-initialized `Recall_Test` AVD booted successfully after first-boot system ANRs settled. No existing AVD data was copied or wiped. A debug client (build 1338) was installed only in this new empty test device.

Native interaction testing exposed an Android modal lifecycle bug: dismissing the overview on its initial hidden render, and again during visibility cleanup, could leave it unable to open or reopen. The effect now pairs each presentation with one dismissal and does nothing while already hidden. After the fix, all 12 flow groups passed at font scale 1.0 in both appearances: memory creation/validation, correction/history and cancel/confirm forget; source pagination and revision changes; topic and decision source opening, returning and reopening; missing/changed originals; legacy summaries. [Normal-text receipt](recall-android-normal-2026-10-29.json), [created memory](../assets/ui/2026-10-29/android-memory-created-light.png), [original message](../assets/ui/2026-10-29/android-original-message-dark.png). Raw captures remain in `.context/android-recall-normal-4`.

All 12 groups also passed at font scale **2.0**, split across two runs. The [first larger-text run](recall-android-large-first-2026-10-29.json) passed all six dark groups, then stopped when unpaced ADB typing saved a truncated sentence in light appearance. The harness now types word chunks and asserts the entire field value before saving. The [targeted light retry](recall-android-large-light-2026-10-29.json) passed all six groups. A preceding history-selector mismatch was corrected to match Android's combined revision/date/text node. These test failures remain recorded; they are not counted as complete passing runs. Inspected larger-text captures show [dark overview](../assets/ui/2026-10-29/android-overview-large-dark.png), [light overview](../assets/ui/2026-10-29/android-overview-large-light.png), [dark memory](../assets/ui/2026-10-29/android-memory-created-large-dark.png) and [light memory](../assets/ui/2026-10-29/android-memory-created-large-light.png). Text scale was restored to 1.0; the fixture app, its Metro server and the dedicated emulator were stopped. Mobile TypeScript, focused Android component lint and Python syntax checks passed.

### Integrated transport and release boundary

The [integrated smoke](recall-provider-evaluation.md#integrated-mobile-client-smoke) passed eight checks using the real mobile room client, daemon handler, SQLite services and live Claude/Codex adapters. It verifies fresh/resumed answers, provider handoff, current-revision citation opening, pairing rejection and memory correction/forgetting over WebSockets. Its relay/authentication and corpus are synthetic; native fixtures separately cover component interaction. Signed-in hosted routing and physical candidate acceptance remain with **LUCI-527**, including exact mobile/daemon version compatibility, account/computer changes and offline recovery. No deployment or publication is part of these local receipts.

## Coverage and operating limits

- Code originals and source-linked timelines are indexed locally, including archived worktrees still accessible to the configured repository allowlist. Cleared history is removed from recall; older imports lacking original text cannot acquire invented provenance.
- Ask can retrieve this shared evidence, but its own historical chat archive is not indexed. External provider history is not imported.
- Repository scope and project scope are explicit IDs. Repository names do not silently associate chat history with a same-named project. Live project reads and personal notes/journal have separate tools and coverage notices.
- Recall is a bounded initial selection plus further tools. Project candidates paginate in groups of 100; one relevant comment per selected task is included initially. Other milestones/comments remain available through list/read tools.
- Structured memory is local SQLite with one-time legacy import, a generated personal export, optimistic revisions and mutation receipts. It has no cross-computer synchronization. Pairing-credential rotation currently makes the previous corpus unavailable instead of transferring ownership.
- Forgotten sourced facts suppress their original conversation in recall and timelines conservatively, including paraphrases. Original data and previously supplied provider context remain; start a fresh chat after forgetting. Unknown-provenance imports support exact-fact suppression only.

These limitations are also described in the README and returned source coverage. Shared-message analysis, proactive monitoring and implicit personal-to-project sharing were not enabled.


## PR integration checks

Integrated main `66a7a678` in merge commit `27098415`, preserving the newer worktree lifecycle, coding progress, Live Activities and overview header/status behavior. The source-navigation test now recognizes decisions as buttons and restores the menu after the overview test. Full mobile checks caught the missing Android Memory icon and navigation-catalog entries for recall and Live Activity screens; both were corrected.

Shared, runtime, notes, MCP and daemon builds passed. Mobile types, full mobile lint (zero errors, 109 warnings) and Android static coverage passed. The runtime suite passed 261 tests after the Claude completion-receipt correction in `2d2af415`, MCP passed 31, shared contracts passed 168, and notes passed 12. Provider runtime pin checks passed. The full daemon run passed 567 of 570; its three bootstrap fixture failures were caused by omitting `TEST_NPM_CLI` when invoking the runner directly. All three passed with the installed npm CLI configured. The mobile run passed 607 of 608; after updating the navigation catalog, both route-catalog checks passed. Original failing logs and focused passing retries are retained under `.context/recall-merge-*`; neither initial full run is claimed as an uninterrupted pass.

The existing iPad Pro 13-inch (M5), iOS 26.5, passed `testOverview` and `testSourceLinks` together: two tests, zero failures, 160.345 seconds. This exercises the 44-point header target, summary progress, topic/decision navigation and missing/changed/legacy sources after integration. The app data-container identity and `large` text size were unchanged. No iPhone was created and the installed iPad app was retained. Result: `.context/ipad-recall-merge.xcresult`.

The dedicated synthetic Android device passed all six dark-appearance groups at its observed font scale 2.0 after dismissing a System UI ANR from boot. The first attempt blocked on that system dialog and is not a passing run. Receipt and inspected captures are in `.context/android-recall-merge-retry`; the earlier light-appearance results remain above. Both fixture apps, the dedicated Android emulator and the preview server were stopped.

The strengthened live smoke passed nine checks, including actual process reuse for both providers, current-revision sources, provider switching and memory correction/forgetting. See the [completion-receipt follow-up](recall-provider-evaluation.md#claude-completion-receipts-and-process-reuse). Signed-in hosted routing and physical release acceptance remain LUCI-527; production semantic search remains deferred.
