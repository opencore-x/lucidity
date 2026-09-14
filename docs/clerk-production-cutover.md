# Clerk production cutover

The website and mobile must use the same production Clerk instance. The API's
`CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` and EAS production's
`EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` must be a matching live pair. The production
frontend is `clerk.lucidity.my`; the account portal is `accounts.lucidity.my`.
`APP_ENV=production` now rejects mobile builds without a `pk_live_` key.

## Preserve account ownership

Clerk imports create new Clerk IDs. Lucidity's `users.id` UUID owns application
data and must stay unchanged. Export the old instance using Clerk's supported
user export, import verified identities and password hashes into production,
and record each old ID as the imported user's `external_id`. Keep exports and
credentials outside Git with restricted file permissions.

Apply migration `0035_clerk_production_identity` with `db:migrate` after checking
the database migration journal. Using the explicit import mapping, transactionally
move each matched `users.clerk_id` into `users.legacy_clerk_id` and replace
`clerk_id` with the new production ID. Check the old ID and Lucidity UUID in each
update; abort on unexpected mappings. Never link accounts merely because an
unrecognized Clerk identity presents an existing email address.

## Temporary compatibility

During the cutover the API can accept existing development sessions with:

- `CLERK_LEGACY_PUBLISHABLE_KEY`: the previous development publishable key.
- `CLERK_LEGACY_SECRET_KEY`: its matching secret key.
- `CLERK_LEGACY_AUTH_UNTIL`: an explicit ISO timestamp in the future.

Compatibility is off unless the primary key is live and all three legacy
settings are present. The token's exact issuer selects the Clerk verifier;
Clerk still verifies its signature and session claims. The middleware also checks
the verified issuer against the selected instance: the SDK caches signing keys
by key ID across clients, so selecting another secret key alone does not enforce
the deadline after both keys have entered that cache. Unknown legacy users
cannot create Lucidity accounts. Both mapped identities resolve to the original
Lucidity UUID. API keys and computer records keep their existing ownership.

The deadline disables legacy verification automatically. Once store testers have
updated, remove the three legacy environment variables and revoke the old key.
Keep the identity mapping for audit and rollback until the cutover is confirmed.

## Release order and verification

1. Configure production DNS/TLS, provider credentials, and native redirect URLs
   (`lucidity://` and `lucidity://sso-callback`). Publish the Google OAuth audience.
2. Import users, apply the nullable database migration, and deploy the API support.
3. Update the identity mapping and API keys together. Update EAS production and
   local `.env.production`; retain development settings in `.env`.
4. Verify new and legacy signed sessions resolve to the same Lucidity UUID and
   that an unrelated identity cannot claim its email. Check the live connect page
   serves the production key and no development badge.
5. Release new iOS and Android builds through EAS; verify their submissions and
   availability in TestFlight and the Play internal track.

Before completion, compare application user UUIDs and data counts with the
pre-cutover backup. If rollback is necessary, restore the previous API key pair
and the explicit old Clerk IDs from that backup; do not delete application data.
