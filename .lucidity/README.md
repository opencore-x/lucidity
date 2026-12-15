# .lucidity

Files that belong to the Lucidity product itself and are safe to commit and share: how we work with agents, conventions, and reference material. Anything agent-specific stays where its tool expects it (`.claude/`, `.agents/`). Anything that may hold credentials, handoff scratch or per-person state stays in the gitignored part of `.claude/`.

This is not the same as `~/.lucidity/` in a user's home directory, which holds one computer's runtime data (worktrees, incident bundles, diagnostics).

This repository uses Lucidity's [built-in delegation guidance](../apps/daemon/src/coding/delegationGuidance.ts). The folder alone leaves those defaults active. Adding `orchestration.md` here replaces them with a prompt to read that file.

Keep project-specific build and release rules in the [development workflow](../docs/development-workflow.md).
