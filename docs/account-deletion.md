# Account deletion

Ticket #442 adds Settings → Account → Delete account. The person types their exact
account email; the button remains disabled until it matches. The server repeats this
check and requires an active Clerk session with strict recent verification. Verification
supports password, email/SMS code and MFA. Unsupported factors return through sign-in.
Completing verification never submits deletion automatically.

Deletion atomically removes personal hosted data, credentials and computer connections,
and records a durable Clerk cleanup job. Shared organization/project work retains
anonymous authorship. Sole organization owners and owners of shared personal projects
must resolve ownership first. Personal vault files and copies on computers are retained.
The privacy page describes these boundaries.

The worker retries current and legacy Clerk identities, treating already-deleted users
as success. Raw identity IDs are cleared on completion. Hashed tombstones prevent stale
tokens or concurrent account creation from recreating a deleted identity. Relay peers
are disconnected and API keys become unusable when the local transaction commits.

The phone records an attempt before sending it. A lost response is checked on restart
without reissuing deletion. Accepted requests unmount account providers, clear local
account caches/drafts/credentials, and sign out; failed cleanup can retry. If the session
has ended before the result can be confirmed, the screen explains the uncertainty and
offers device cleanup followed by sign-in to retry if the account still exists.

## Validation

- 349 API tests pass against fresh PostgreSQL databases using the real migrations.
  Deletion cases cover exact confirmation, revoked sessions, API-key rejection,
  organization/shared-project protection, migrated journals, idempotency, provider
  failure, both Clerk instances, cross-account isolation and stale-token resurrection.
- Mobile tests cover exact confirmation, email/social verification factors, MFA,
  cache ownership, delayed writes, lost responses and cleanup retries.
- API and mobile TypeScript checks pass. Mobile lint passes with existing warnings.
- The native iOS fixture exercises the actual screen with synthetic authentication,
  deletion failures and success. See `apps/mobile/scripts/account-deletion-preview`.
- Live Clerk deletion, physical-device cleanup and an Android device run remain release
  checks. The repository's Android compatibility check currently reports pre-existing
  missing twins/icons and a missing `TaskReminderRows` export outside this change.

## Release order

Apply database migration `0058_account_deletion.sql` before deploying the API. Keep
`CLERK_LEGACY_SECRET_KEY` available until migrated-account cleanup is complete. Deploy
the mobile client after the API. Monitor `[account-deletion]` worker errors and incomplete
`account_deletions` rows; a provider outage must leave the queue available for retry.
No production migration, deployment or real-account deletion is part of this change.
