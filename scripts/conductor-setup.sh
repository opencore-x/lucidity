#!/usr/bin/env bash
# Runs when Conductor creates a workspace (see .conductor/settings.toml), and in a new Lucidity
# worktree when it is set as this repository's setup command.
set -euo pipefail

# A fresh worktree has no node_modules and no dist/ for @lucidity/shared and @lucidity/db, so the
# API and Metro can't resolve them. pnpm links from the shared store and turbo replays the package
# builds from its cache.
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@lucidity/shared --filter=@lucidity/db

# Agent skills are gitignored downloads pinned by skills-lock.json. Restoring them from GitHub takes
# over a minute, so take the main checkout's copies instead: .agents/skills is what Codex reads and
# the .claude/skills links are what Claude reads. cp -R keeps those links as links.
root="${LUCIDITY_ROOT_PATH:-${CONDUCTOR_ROOT_PATH:-}}"
if [ -n "$root" ] && [ "$root" != "$PWD" ] && [ -d "$root/.agents/skills" ]; then
  mkdir -p .agents/skills .claude/skills
  cp -Rn "$root/.agents/skills/." .agents/skills/ || true
  cp -Rn "$root/.claude/skills/." .claude/skills/ || true
fi
