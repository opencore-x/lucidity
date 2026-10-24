# Chat attachments

Coding replies can attach screenshots, PDFs and other outputs to the existing user-owned Notes vault. Apple handles file sync. Files live under `Artifacts/<project>/` in their original formats, separately from the coding checkout. The future Vault screen can browse the same files without a storage migration.

The coding MCP server exposes `attach_file(path, project?, caption?)`. It copies a selected regular file from a configured coding folder, refuses files over 100 MB, and returns a receipt only after the copy is complete. Temporary simulator outputs must first be copied into the checkout. Each save creates its own directory, preserving existing files and user edits. The companion chat's restricted tool set does not gain filesystem access.

An attachment carries a content fingerprint, vault-relative path, name, size, media type and optional caption. The file bytes stay in the vault; this metadata travels through the existing chat relay and durable conversation history. Both coding providers recognize successful Lucidity tool receipts. Replayed events are deduplicated, and transcript exports retain the file reference.

On iOS, a card opens a verified local snapshot through Quick Look or the system share sheet. Show in Notes selects the matching file in the existing browser. When a file moves within the vault, its size and content fingerprint locate the saved bytes again. Editing or deleting those bytes can make an old attachment unavailable; attaching the edited output creates a new identity. Identical content attached twice in one reply appears once.

A save on the computer is not a cross-device sync receipt. Missing files show a retry state and are checked again when iCloud metadata changes or the app returns to the foreground. Native reads validate the current Apple account, reject unsafe paths and clear disposable preview files after account changes. A computer and phone connected to different vaults cannot resolve each other's files. Development and production apps use separate iCloud containers.

This is Apple-first. Android retains attachment references and explains that the files are in iCloud; another storage provider is not implemented. iOS needs a native build with runtime `10-icloud-chat-artifacts`, plus the updated daemon/MCP packages. Older native clients show an update message. No hosted blob store, provider picker, automatic collection of every inspected image, or public file links are added.

Validation uses synthetic files and the [native preview](../apps/mobile/scripts/artifact-preview/README.md). It does not move personal Notes, change the running daemon, or establish physical iPhone/Mac iCloud propagation.

At source `aa5b1b2a`, focused storage, provider, history, worktree, backend and native Foundation checks passed, along with mobile type checking, both platform bundle exports and an iOS simulator build. A stdio MCP smoke check saved byte-identical content and retained it after deleting the synthetic checkout. Native iOS acceptance covered thumbnails, repeated preview dismissal, the share sheet, renamed-file navigation, missing-file retry and live text-size changes; [capture context and limits](design-references/lucidity-ui.md) are recorded separately.
