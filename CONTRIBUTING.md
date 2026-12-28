# Contributing to Lucidity

Thanks for the interest. A few notes on the current state.

## Pull requests

We're preparing Lucidity for open source. Public pull requests will open once we've published the code in scope, its license, and the contribution terms.

## Issues are welcome

Bug reports, feature ideas, and design feedback are useful and read.

When filing:

- **Bugs** — please include OS/device, steps to reproduce, what you expected,
  and what happened. Screenshots help.
- **Feature ideas** — describe the use case, not just the feature. "I want X"
  is harder to act on than "When doing Y, I struggle with Z, and X would
  help."
- **Architecture / design feedback** — file as an issue with the `discussion`
  label. Be direct; nuanced disagreement is the point.

## Security issues

Do not file security issues in the public tracker. See [`SECURITY.md`](SECURITY.md).

## Maintaining the changelog

Update [`CHANGELOG.md`](CHANGELOG.md) alongside each user-visible feature or fix.

- Add a concise entry under **Unreleased**, grouped under Added, Changed, Fixed,
  Removed, or Security as appropriate. Describe the effect for users and name
  the affected component: daemon, CLI, MCP, iOS, Android, web, or API.
- Include any required migration, update, or restart. Internal refactors and
  routine dependency changes only need entries when they affect users.
- When a component ships, move its entries into a section with its actual
  version or deployment identifier and release date (`YYYY-MM-DD`). Link the
  release notes when available, and leave other components' pending entries
  under Unreleased.
- A tested build, merged commit, or local hotfix is not a public release. Record
  local activation explicitly when relevant; do not imply that everyone has
  received the change.
- Use the matching changelog entries as the starting point for release notes.
  Backfill older releases only from verified release records.

## Licensing of contributions

See [`LICENSE`](LICENSE) for the terms that apply to this checkout. The contribution terms will describe how to license new work and confirm the rights to submit it.

## Conduct

Be useful, be specific, be kind. Disagreement is fine; rudeness wastes
everyone's time.
