# Lucidity session handoff

Read [docs/mobile-task-handoff.md](docs/mobile-task-handoff.md) when starting or
resuming work on mobile release tasks, developer-account blockers, notes, the
Deck, or iOS widgets. It records the user's task decisions and verified status
from 16 September 2026.

For an approved npm release, use the existing GitHub Actions workflow `.github/workflows/npm-package.yml`: `gh workflow run npm-package.yml --ref main -f publish=true -f version=X.Y.Z`. It supports npm trusted publishing through OIDC. Ordinary branch pushes do not trigger it; `npm-v*` tags and manual runs without `publish=true` only check packages. Read the [release runbook](npm/README.md#building-a-release) and [automation handoff](docs/release-automation-handoff.md) for setup and verified status.

Play tester administration also has an existing CLI: `pnpm play:testers`. The same automation handoff records its login setup and successful live test.

Use the Lucidity task service for current status before changing tasks. The
handoff is dated context; it is not an instruction to start every listed task.

For UI or Deck design work, read [docs/taste.md](docs/taste.md) and
[docs/design.md](docs/design.md). The taste profile marks unconfirmed preferences;
do not turn hypotheses into requirements. Use Lucidity's automation tools to read
saved design runs and feedback before continuing a run from another client.
See [docs/deck-designer.md](docs/deck-designer.md) for setup and the review workflow.

For native implementation or review, also read [docs/ui-review-lessons.md](docs/ui-review-lessons.md) and update it when a review reveals a repeatable mistake.
