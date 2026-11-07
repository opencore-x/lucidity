# Lucidity Code

Electron, React and Monaco workbench restored from `feat/lucidity-code` at
`f19f3fda`. The editor, split views, recovered drafts, Git views and terminal UI
are preserved. Its independent provider host is being replaced by the paired
Lucidity daemon. See [the continuity checkpoint](../../docs/lucidity-code-handoff.md)
and Lucidity parent task #550 for the current integration state.

```sh
corepack pnpm install
corepack pnpm --filter @lucidity/desktop check-types
corepack pnpm --filter @lucidity/desktop build
corepack pnpm --filter @lucidity/desktop start
```

The renderer and Monaco workers are bundled locally. The sandboxed preload
exposes scoped IPC; the renderer has no Node or provider credentials. Closing
the window flushes editor and chat drafts before exiting. Desktop currently
opens disconnected while authentication and daemon operations are integrated.

For isolated UI checks, set `LUCIDITY_CODE_DATA` to a new directory under
`.context/` and `LUCIDITY_CODE_TEST_HIDE=1`. Preserve the normal application
profile and all existing worktrees. Do not use a live repository for acceptance
tests. A historical local-host profile requires the explicit import flow;
copying or deleting its metadata is not a supported migration.

Monaco remains pinned to 0.55.1 with the original word-highlighter cancellation
workaround in `vite.config.ts`. A VS Code extension host and full project LSP
are outside the restored implementation. macOS and Windows packaging and
real-provider continuity require fresh acceptance before distribution.
