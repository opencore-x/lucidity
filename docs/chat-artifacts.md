# Chat artifacts in the Notes vault (superseded)

Superseded on 22 November 2026 by the daemon-owned attachment store in [chat-attachments.md](chat-attachments.md). `attach_file` no longer writes into the Notes vault and the daemon no longer emits `artifact` frames; files saved under `Artifacts/` before that date stay where they are and are not readable through the new commands. The rest of this page describes the earlier design.

Coding replies can attach screenshots, PDFs and other outputs to the existing user-owned Notes vault. Apple handles file sync. Files live under `Artifacts/<project>/` in their original formats, separately from the coding checkout. The future Vault screen can browse the same files without a storage migration.

The coding MCP server exposes `attach_file(path, project?, caption?)`. It copies a selected regular file from a configured coding folder, refuses files over 100 MB, and returns a receipt only after the copy is complete. Temporary simulator outputs must first be copied into the checkout. Saves share an `Artifacts/<project>/<YYYY-MM-DD>/` folder by UTC date. Duplicate filenames receive a unique suffix; exclusive copies preserve existing files and user edits even when saves run concurrently. Existing attachment paths stay valid. The companion chat's restricted tool set does not gain filesystem access.

An attachment carries a content fingerprint, vault-relative path, name, size, media type and optional caption. The file bytes stay in the vault; this metadata travels through the existing chat relay and durable conversation history. Both coding providers recognize successful Lucidity tool receipts. Replayed events are deduplicated, and transcript exports retain the file reference.

On iOS, a card opens a verified local snapshot through Quick Look or the system share sheet. Show in Notes selects the matching file in the existing browser. When a file moves within the vault, its size and content fingerprint locate the saved bytes again. Editing or deleting those bytes can make an old attachment unavailable; attaching the edited output creates a new identity. Identical content attached twice in one reply appears once.

The compact card uses a small thumbnail beside the filename and file size. Tap that row to open the full file. The menu contains Share, Show in Notes and Show details, which expands the full filename and caption. iOS uses native Liquid Glass with an opaque fallback for Reduce Transparency and unsupported platforms. The [25 October preview](../apps/mobile/scripts/artifact-preview/README.md) records the layout and action-routing checks separately from native file presentation.

A save on the computer is not a cross-device sync receipt. Missing files show a retry state and are checked again when iCloud metadata changes or the app returns to the foreground. Native reads validate the current Apple account, reject unsafe paths and clear disposable preview files after account changes. A computer and phone connected to different vaults cannot resolve each other's files. Development and production apps use separate iCloud containers.

For production Lucidity on the phone, the Mac's `~/.lucidity/config.json` `notesPath` must point to `~/Library/Mobile Documents/iCloud~my~lucidity/Documents` (expanded to an absolute path in the generated MCP environment). The `iCloud~my~lucidity~dev` folder belongs to Lucidity Dev. Testing the development app must not leave normal coding chats pointed at that folder. A vault correction also needs the `LUCIDITY_NOTES_PATH` entries in the generated `~/.lucidity/coding-mcp.json` and `~/.lucidity/mcp.json` updated, or those files regenerated at the next safe daemon restart. Already-running MCP processes retain their original environment; new coding invocations read the corrected configuration.

When restoring attachments saved into the wrong container, copy only `Artifacts/` into the intended vault, preserve relative paths and verify file hashes without replacing existing files. Keep the original copies. Cloud placeholders may require `FileManager.startDownloadingUbiquitousItem` and `NSFileCoordinator` reads before copying. Existing chat receipts then resolve the copied files without attaching them again, once iCloud sync reaches the phone. Do not merge the two apps' whole Notes vaults or change their container entitlements to repair a computer configuration mistake.

This is Apple-first. Android retains attachment references and explains that the files are in iCloud; another storage provider is not implemented. iOS needs a native build with runtime `10-icloud-chat-artifacts`, plus the updated daemon/MCP packages. Older native clients show an update message. No hosted blob store, provider picker, automatic collection of every inspected image, or public file links are added.

Validation uses synthetic files and the [native preview](../apps/mobile/scripts/artifact-preview/README.md). It does not move personal Notes or change the running daemon.

At source `aa5b1b2a`, focused storage, provider, history, worktree, backend and native Foundation checks passed, along with mobile type checking, both platform bundle exports and an iOS simulator build. A stdio MCP smoke check saved byte-identical content and retained it after deleting the synthetic checkout. Native iOS acceptance covered thumbnails, repeated preview dismissal, the share sheet, renamed-file navigation, missing-file retry and live text-size changes; [capture context and limits](design-references/lucidity-ui.md) are recorded separately.

On 24 October 2026, source `0e69f50c`, physical acceptance used signed development build 0.12.0 (2238) on an iPhone 14 Pro running iOS 26.5.2. The real MCP tool saved a synthetic PNG and PDF into `iCloud.my.lucidity.dev`; both reached the phone and rendered in production chat cards. Quick Look opening/dismissal and native Share presentation/dismissal worked for both files. A temporary route supplied the real receipts to ChatSurface without sending a provider turn. After signing in, Show in Notes selected the exact PNG and PDF in the existing browser. Live project navigation is checked separately. Authenticated provider-to-phone delivery is covered below; external share delivery remains unverified. Private captures are retained in `.context/artifact-phone`.

A subsequent live coding turn saved both files but exposed a missing daemon event classification: `artifact` bypassed the durable stream log. A fresh authenticated Codex test confirmed that the provider emitted the valid receipt. Attachment events now receive sequence numbers and persist before delivery. The socket regression covers PNG and PDF delivery, disconnect/reconnect and exact replay without repeating file saves; it fails on the original code.

With the corrected daemon, two user-requested coding turns each delivered a PNG
and PDF into the live worktree chat. The user confirmed the old attachments were
visible. At source `277956a4`, the physical phone retained both pairs through a
JavaScript reload and history refresh, with no duplicate message IDs. The same
check verified that an earlier locally rejected request stayed before the later
successful replies instead of repeatedly appearing at the end as a new offline
warning. A subsequent healthy presence update did not mark the current reply
interrupted. No files were attached again during this diagnosis. The 96 targeted
mobile tests and type checking passed; targeted lint had zero errors and four
existing warnings. Opening and sharing these final live reply cards was not
repeated, so the earlier native action checks retain their separate scope.
