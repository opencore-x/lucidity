# Release readiness implementation — 27 October 2026

All changes are local commits on the release-readiness worktree. No push, merge,
API deployment, production migration, real account deletion, or store upload was
performed. The release checklist remains in task #460.

## Implemented

- Apple revocation before Clerk identity removal, with encrypted durable retry
  checkpoints, current/legacy instance configuration and a recovery runbook
  (`98ba9a25`; migration 0079).
- Retained report evidence survives account deletion with nullable account links;
  the existing 90-day purge still applies (`73f7921f`; migration 0080).
- Corrected deletion disclosure and verification placement (`7efe1cba`), then
  moved verification errors beside those controls after native testing (`a07cef9a`).
- Authorized, snapshotted public/shared content reports, moderator redaction and
  mobile entry points (`461040a6`, `6c48cb59`; migration 0081). Android's new flag
  icon has a mapping (`2d61b4aa`). See [reporting coverage](messaging-safety.md).
- Thirteen collected-data categories and appropriate purposes in the iOS manifest
  (`211d0910`). See [privacy inventory](ios-privacy-manifest.md).
- Existing incoming-message width/colour fixes passed fresh native verification.
  A live Dynamic Type change exposed stale bubble measurements; `f537b2c1`
  recreates the bubble's native subtree when font scale changes.

## Automated validation

Shared/database/decisions and API builds, mobile type checking, full iOS JavaScript
export, seven provider-cleanup tests, five account-deletion integration tests,
15 report/safety integration tests, seven organization privacy tests, and six
mobile deletion tests passed. Database tests used disposable local PostgreSQL,
not production services. Focused mobile lint had no errors; existing warnings
remain. The new reporting integration tests cover permission checks, evidence,
deduplication, limits, deletion and moderation.

Android parity remains failing on existing missing `archivebox`/`chart.bar` mappings,
the missing `TaskReminderRows` export and modules without Android twins. The new
flag mapping was corrected; this is not an Android native acceptance pass.

## Native verification

Fresh local Debug simulator build 0.14.0 (2399), iPhone 17 Pro, iOS 26.5. Xcode
build succeeded. Its app manifest contains 13 collected-data categories and four
required-reason API categories after CocoaPods aggregation. This unsigned debug
build is not the App Store candidate. The final JavaScript checks include the
follow-up commits above, served through the repository's isolated previews.

| Flow | Observed result |
| --- | --- |
| Chat | Short and multiline incoming text visible in dark/light; long-press Report targets the correct message and peer. Accessibility-large cold launch, live size increase, scrolling and return to default pass after the measurement fix. |
| Shared-content reporting | A task has no guessed author/block control. Failed submission retains the form; retry succeeds with the same report ID. Unavailable content offers retry and no Send action. Profile blocking, blocked-people navigation and confirmed unblocking pass. Dark/light and accessibility-large report layouts inspected. |
| Deletion | Incorrect email cannot continue; exact email starts verification at the top. Wrong code preserves the account and shows a nearby error. Correct code returns to final confirmation with email retained. Simulated server failure preserves the form; retry reaches synthetic sign-out. |

The fixtures mock identity, APIs and destructive effects. They do not establish
live delivery, real Apple/Clerk credentials, physical-device storage cleanup,
moderator response or every report entry point's native navigation. Safety and
deletion previews use fallback native typography; chat loads the production fonts.
The preview setup needed current query context, pnpm font serving, Babel helper
resolution and a valid local API URL. Fast simulator typing dropped characters;
visible values were checked and corrected before submitting.

[Native captures](design-references/lucidity-ui.md#27-october-2026-release-readiness)
are review evidence, not App Store marketing screenshots. Original accessibility
trees, build logs and intermediate captures remain in the ignored `.context/`
directory. The first build was interrupted, resumed from cache, and completed;
there was no disk-full error. Free space was monitored from 8.3 GB to about 5 GB. After verification, this
run's generated compilation/index/module caches were removed, restoring 8.3 GB
free. The built app and evidence remain; synthetic servers and test PostgreSQL
were stopped.

## Remaining release work

Deploy migrations 0079–0081 and the API before the mobile report actions. Configure
Apple credentials and the dedicated token-encryption key; exercise real Apple
revocation, retry and re-signup. Reconcile App Store Connect privacy answers,
inspect the signed archive, and produce a new native release build. Physical
phone/iPad, real moderator and final candidate acceptance remain open. Provision
the dedicated Code/Squad reviewer computer/account, finish store screenshots and
listing fields, then submit through the release workflow. No release gates were
closed solely on synthetic preview evidence.
