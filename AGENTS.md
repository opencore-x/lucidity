# Lucidity session handoff

## Development and release workflow

Every PR needs a `Fallback cleanup:` line with Lucidity task IDs or `none`.
Before merging a temporary compatibility fallback, verify its cleanup ticket and
removal condition. Review open tickets at every release. Follow the
[compatibility policy](docs/development-workflow.md#compatibility-fallbacks).

Before delegating work or running heavy jobs, read the
[project constraints](docs/development-workflow.md#local-builds-and-worker-prs).

Do not use GitHub-hosted macOS runners. Mac builds run locally on the Mac mini;
Actions jobs target only `[self-hosted, macOS, ARM64, lucidity-mac-mini]`, with no
hosted fallback. Keep required native checks intact. See the runner policy in
[docs/development-workflow.md](docs/development-workflow.md).

Read [docs/development-workflow.md](docs/development-workflow.md) before PRs,
merges, CI changes or releases. Feature branches start from `origin/dev` and PRs
explicitly target `dev`. `main` accepts reviewed release batches or hotfixes after
the exact candidate passes **Prerelease approval**. Use
`node scripts/prerelease/promote.mjs PR_NUMBER` for main promotions; do not bypass
it with a raw merge. Preserve focused commit history and never squash. A new
source, version/config change or changed main base requires new verification.

Use the guarded mobile release/OTA scripts and the API deployment workflow.
Missing, failed, cancelled or skipped required checks cannot authorize release.
GitHub billing failures are infrastructure blockers, not passes. Branch
protection is still plan-dependent; report that limitation instead of claiming
the GitHub UI prevents merges. Keep task #549 open, recording measured CI
optimization and verification results for future agents.

Read [docs/mobile-task-handoff.md](docs/mobile-task-handoff.md) when starting or
resuming work on mobile release tasks, developer-account blockers, notes, the
Deck, or iOS widgets. It records the user's task decisions and verified status
from 16 September 2026.

For an approved npm release, use the existing GitHub Actions workflow `.github/workflows/npm-package.yml`: `gh workflow run npm-package.yml --ref main -f publish=true -f version=X.Y.Z`. It supports npm trusted publishing through OIDC. Ordinary branch pushes do not trigger it; `npm-v*` tags and manual runs without `publish=true` only check packages. Read the [release runbook](npm/README.md#building-a-release) and [automation handoff](docs/release-automation-handoff.md) for setup and verified status.

Routine npm releases do not require local `npm login`, `npm whoami` or `npm trust
list`. A local 401 does not test GitHub OIDC or block an approved workflow run.
Request npm account authentication only for initial trust setup or a confirmed
package-settings repair, following the runbook; do not recreate validated trust
or add a stored npm token to work around an expired local session.

Play tester administration also has an existing CLI: `pnpm play:testers`. The same automation handoff records its login setup and successful live test.

For installed daemon development refreshes, use `pnpm daemon:reload` and the
retention commands in [docs/development-workflow.md](docs/development-workflow.md).
Do not add one-off activation scripts or kickstart an installed daemon after only
building the checkout. From an active Code turn use `--prepare-only`. If an activation was
cut off by its own restart, run `pnpm daemon:reload` again from a new session to finish it.

Use the Lucidity task service for current status before changing tasks. The
handoff is dated context; it is not an instruction to start every listed task.

For UI or Deck design work, read [docs/taste.md](docs/taste.md) and
[docs/design.md](docs/design.md). Use [docs/ui-audit.md](docs/ui-audit.md) to review
the changed surface and its interaction states before calling UI work complete;
for app-wide reviews, record coverage and findings using that guide.
The taste profile marks unconfirmed preferences;
do not turn hypotheses into requirements. Use Lucidity's automation tools to read
saved design runs and feedback before continuing a run from another client.
See [docs/deck-designer.md](docs/deck-designer.md) for setup and the review workflow.
For saved pins and small UI details, use the [reference index](docs/design-references/README.md).
Keep inspiration separate from approved patterns and code tokens.

For Lucidity Code desktop UI work, also inspect the dated [Conductor screenshot reference](docs/design-references/conductor.md) before changing the layout. Keep Lucidity branding and mobile terminology while simplifying the interface.

For native implementation or review, also read [docs/ui-review-lessons.md](docs/ui-review-lessons.md) and update it when a review reveals a repeatable mistake.
