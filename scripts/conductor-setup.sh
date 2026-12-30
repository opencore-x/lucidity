#!/usr/bin/env bash
# Optional Lucidity development worktree setup. The filename is retained for
# repository settings that already point to this script.
set -euo pipefail

# A fresh worktree has no node_modules and no dist/ for @lucidity/shared and @lucidity/db, so the
# API and Metro can't resolve them. pnpm links from the shared store and turbo replays the package
# builds from its cache.
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@lucidity/shared --filter=@lucidity/db

# Agent skills are gitignored downloads pinned by skills-lock.json. Restoring them from GitHub takes
# over a minute, so take the main checkout's copies instead: .agents/skills is what Codex reads and
# the .claude/skills links are what Claude reads. cp -R keeps those links as links.
root="${LUCIDITY_ROOT_PATH:-}"
if [ -n "$root" ] && [ "$root" != "$PWD" ] && [ -d "$root/.agents/skills" ]; then
  mkdir -p .agents/skills .claude/skills
  cp -Rn "$root/.agents/skills/." .agents/skills/ || true
  cp -Rn "$root/.claude/skills/." .claude/skills/ || true
fi
