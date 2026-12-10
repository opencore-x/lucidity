# .lucidity

Files that belong to the Lucidity product itself and are safe to commit and share: how we work with agents, conventions, and reference material. Anything agent-specific stays where its tool expects it (`.claude/`, `.agents/`). Anything that may hold credentials, handoff scratch or per-person state stays in the gitignored part of `.claude/`.

This is not the same as `~/.lucidity/` in a user's home directory, which holds one computer's runtime data (worktrees, incident bundles, diagnostics).

- [orchestration.md](orchestration.md): how an orchestrator agent delegates to worktree agents, reviews and merges.
