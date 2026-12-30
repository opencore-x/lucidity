# Lucidity agent instructions

Start with the [repository guide](docs/repository-guide.md) for the workspace map.
For a failure or surprising result, read the relevant
[troubleshooting guide](docs/troubleshooting/README.md). Add reusable findings
there with the symptom, cause, fix and evidence.

## Development and releases

- Read the [development workflow](docs/development-workflow.md) before delegating
  work, changing CI, opening or merging PRs, or releasing.
- Use standard GitHub-hosted Linux, Windows and macOS runners for CI, builds and
  release work. Keep home computers out of packaging, signing, verification,
  archive uploads, catalog activation and publication. Add and verify a hosted
  workflow for any missing step before shipping.
- Branch from `origin/dev` and target `dev` for feature PRs. Use focused commits
  and preserve history with rebase merges or merge commits. Only promote to
  `main` with `node scripts/prerelease/promote.mjs PR_NUMBER` after the exact
  candidate passes **Prerelease approval**. Source, version, config and base
  changes require fresh verification. Keep CI evidence and required checks intact.
- Include a standalone `Fallback cleanup:` line with Lucidity task IDs or
  `none` on every PR. Verify removal conditions before merging compatibility
  fallbacks and review the open tickets for each release.
  See the [compatibility policy](docs/development-workflow.md#compatibility-fallbacks).
- Use the [release skill](.claude/skills/lucidity-release/SKILL.md), the
  [guarded mobile workflow](docs/development-workflow.md#api-native-mobile-and-ota-releases),
  and the [API deployment](docs/api-deployment.md) and
  [npm publishing](docs/npm-release.md) runbooks. Check live branch protection
  before describing it as enforced. Record CI measurements on task #549.
- For an installed development daemon, follow the
  [reload workflow](docs/development-workflow.md#daemon-development-refresh-and-installation-retention).
  Run `pnpm daemon:reload --prepare-only` during an active Code turn and activate
  in a separate session. Check the actual running revision after activation.
- Check live Lucidity task fields before changing task state. Use the task or
  project record for handoffs, preserving the checked revision and open gaps.

## Read for the work in front of you

| Work | Start here |
| --- | --- |
| Mobile releases, developer accounts, Notes, Deck and widgets | [Mobile handoff](docs/mobile-task-handoff.md), [mobile build and OTA guide](docs/mobile-ota-updates.md), and the current task |
| UI and Deck design | [Taste](docs/taste.md), [design guide](docs/design.md), and [design references](docs/design-references/README.md). Use Lucidity Automations to load saved Deck runs and feedback, and review the result against the [UI audit](docs/ui-audit.md). |
| Native implementation and review | [UI review lessons](docs/ui-review-lessons.md). Record repeatable new findings there. |
| Fast AI actions | [Fast AI](docs/fast-mode.md) for current inputs and routing. |
| Play Internal tester access | `pnpm play:testers` and the [release automation handoff](docs/release-automation-handoff.md). |
