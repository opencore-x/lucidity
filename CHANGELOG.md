# Changelog

User-visible changes to Lucidity, newest first. Each release names the component
it ships; daemon, mobile, web, and API releases can happen independently.

## Unreleased

These changes are prepared but have not shipped in a public release.

### Changed

- **Code / daemon:** Worker replies now lead with results and use a person's
  name or @handle for new direct feedback when known. Routine workflow
  instructions no longer call for a separate feedback line.
- **Licensing / daemon packages:** Lucidity-owned code uses the Lucidity Commercial
  License. New packages omit original Lucidity source and source maps, retaining
  runtime code and third-party notices. Earlier releases keep their original
  licenses. Requires a new verified release; existing installers are unchanged.

### Added

- **Android:** Voice settings offer optional offline Kokoro replies with six
  English voices and experimental Parakeet dictation, with explicit model
  downloads, progress, cancellation, verification and removal. System speech
  remains the default. Parakeet can miss words after pauses; physical-phone
  acceptance is pending. Requires a new native Android build, not an OTA update.
- **iOS / Android / web:** Optional Jev smart capture offers project, date and
  duplicate suggestions with Apply, Dismiss and Undo after saving a task. Inbox
  captures can receive project suggestions; explicitly choosing Inbox preserves
  placement. Requires updated clients, an enabled API and an eligible grant.
  Shortcuts need a new native build; Watch/MCP captures remain on their existing
  path. The API foundation is deployed below, with Jev still disabled.
- **Daemon / CLI:** Add explicit Jev evaluation and synthetic smoke commands for
  development. Requires an updated daemon; starting it does not call the provider
  or change Claude/Codex credentials.
- **iOS (validation builds):** Notes opens a personal iCloud Markdown workspace
  with folders, Read/Edit, a formatting toolbar, document import/preview/export,
  and conflict-preserving saves. A right-side file drawer supports browsing while
  editing and contains the light/dark toggle. Documents use a compact filename
  header, floating Read/Edit/Save controls and a lower blurred footer with
  file/folder details; the browser keeps the shared collapsing large title.
  Long-press Delete removes a confirmed note while preserving its folder and
  attachments; this action requires the updated native vault module.
  Requires an iCloud-enabled native build with runtime `4-icloud`; normal store
  builds remain on the existing storage until device acceptance is complete.
- **iOS / Android / API (mobile 0.2.5):** Card Studio adds a free card gallery,
  Daily rhythm, Focus, and Week in view, with removable cards, local flips, and
  immediate preference/check-in updates backed by a durable offline queue.
  Requires mobile runtime 3, the updated API, and migrations 0038–0039.
- **iOS / Android / API:** The Dashboard includes a GitHub contribution card with
  tappable days, past-year navigation, and a GitHub data connection independent
  of Lucidity sign-in. Saved contributions remain visible while refreshing,
  with successful fetches reused for 12 hours. Requires the updated API and mobile
  app, migrations 0036–0037, and server-side GitHub OAuth configuration.

### Fixed

- **iOS / Android:** Task shortcuts keep a visible fill on grouped list backgrounds.
  On iOS, Today replaces its loading sentence cleanly and the inline clock aligns
  with the other symbols. Board-writing instructions now account for both light
  and dark mode. Requires a mobile JavaScript update; the prompt change requires
  an updated daemon/runtime.
- **iOS / Android:** Dashboard task boards use a checklist icon, and the GitHub
  board uses the GitHub logo. Actions stay at the bottom above a reserved area for
  the swipe indicators, and the GitHub action shows loading progress. Deck cards
  and task shortcut tiles now follow the light/dark appearance. Requires a mobile
  JavaScript update.
- **Daemon / MCP:** Chat can recall past visits and activities from spoken
  journals. Phone chat now receives journal context, and journal search can find
  older entries using corrected transcripts and their local dates. Requires a
  daemon update/restart; no mobile app update is needed. The supporting API is
  deployed, and the daemon fix is active in the local installation from commit
  `5049b26a` as of 2026-09-15. These daemon changes still await an npm release.
- **Daemon / Codex:** Auto mode uses automatic approval review for both new and
  resumed conversations, reducing manual permission prompts while retaining the
  workspace sandbox. This fix is active in the local installation; it still
  needs an npm release. Applying the daemon update requires a daemon restart,
  with no iOS app restart needed.
- **iOS / Android:** The computer connection screen recognizes existing setups,
  shows connection details, and keeps setup instructions under “Set up another
  computer.” This prevents an already connected computer from appearing to need
  setup again. Awaiting an app update.

## API a2755a4c — 2026-09-24

Deployed to production as `dep-daq8sf6q1p3s73e9v7r0` after applying migration
`0046_smart_capture`; existing tasks and Watch credentials were preserved.
[Change details](https://github.com/opencore-x/lucidity/pull/359).

### Added

- **API:** Add the backend for optional Jev smart capture, with scoped provider
  context, operator-managed allowances, a daily spending cap and shared outage
  pauses. **Jev remains disabled in production** and no pilot grants were created.
  Enabling it requires a server-held Gateway key, an eligible grant and updated
  clients. Mobile, web and daemon releases remain separate.

### Fixed

- **API:** Private procurement requests and their subtasks respect request
  visibility across task lists, search, comments and public project links.
  API shutdown closes room WebSockets so deployments cannot leave phones and
  computers attached to the old process indefinitely.

## API 5049b26a — 2026-09-15

Deployed to production as `dep-dak58tlckfvc73abci90`.
[Change details](https://github.com/opencore-x/lucidity/pull/343).

### Fixed

- **API:** Journal search finds past visits and activities across all dates,
  using corrected transcripts and returning local dates, bounded excerpts, and
  pagination. Results remain private to the journal owner. No database migration
  or mobile app update is required.

## CLI, daemon & MCP 0.3.0 — 2026-09-12

Published as `@opencorelabs/lucidity@0.3.0`.
[Release notes](https://github.com/opencore-x/lucidity/releases/tag/npm-v0.3.0).
This release does not change the iOS or Android app version.

### Added

- Guided computer setup with `lucidity setup`: connect your Lucidity account,
  choose an AI provider, and save a dedicated, revocable computer credential.
- Optional MCP setup for Claude Code, Codex, or both. Existing connections can
  use `lucidity setup-mcp claude codex`; each client keeps its own subscription
  and settings.

### Changed

- Client setup preserves conflicting MCP entries and reports what needs review.
  Open a new client session after configuration to load the connection.
- MCP tools provide improved approval metadata and error reporting. Both MCP
  entry points report the published package version.

### Requirements

- Node.js 22 or newer. On Windows, the daemon currently runs in a foreground
  terminal.

Earlier releases have not yet been backfilled into this changelog.
