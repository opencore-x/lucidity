# Website preview requests

The production homepage template and licensed local assets live in
`apps/api/assets/website`. `/about` renders it; the existing lucidity.build proxy
maps `/` to that route. The rest of the public pages use the shared website shell.
Downloads use the shared Mac chooser and retain the production Mac release gate.
The earlier `.claude/design/lucidity-build` files remain the approved design study.

After building the API, run `node apps/api/scripts/check-website.mjs` on a Mac with
Chrome. It uses an isolated profile and local fixture server, checks public pages
at 320, 390, 768 and 1440px, and writes screenshots to `.context/website-release`.
It exercises signup loading, failure, retry and success, CSP, fonts, images, dialogs
and no-JavaScript fallbacks. Clerk and storage are fixtures; run the API tests with
a disposable `TEST_DATABASE_URL` for actual persistence and migration coverage.

The public website posts email and device choices to `/early-preview`. The API
saves them in `early_preview_requests` in the existing production database before
confirming success. Migration 0089 only adds a table, so older API code can still
run after it is applied. Repeated requests keep a single normalized address and
merge device choices. No accounts are created and no invitations are sent by this
endpoint. The address has not been verified.

The form records consent to preview invitations and related updates, version
`preview-invitations-2026-12-03`. The privacy page describes collection and removal
through `dev@opencore.in`. Process withdrawal requests from the submitted address
by deleting its row. Remove the remaining roster when the preview program ends.

For an authorized invitation batch, use the existing protected database access to
select `email, platforms, created_at` from `early_preview_requests`, ordered by
`created_at`. Keep exports out of Git, logs and public attachments. Invite Apple
testers through TestFlight, with Watch access through its companion iPhone app;
invite Android testers through the existing Google Play internal testing process.
Do not treat a saved request as a verified account or a delivered invitation.

The endpoint accepts only same-site JSON from lucidity.build (and loopback for
local review), limits bodies to 4 KB, validates device choices, and returns the
same response for new and existing addresses. Process-local limits allow at most
60 requests per minute overall and three per address per hour. They reset on a
process restart and are basic abuse protection, not a distributed quota. No IP
addresses or request bodies are stored in logs by this route. Storage failures
return a generic retryable error; the browser keeps the visitor's input.
