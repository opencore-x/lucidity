# Account devices

Settings → Devices on desktop and mobile lists agent computers separately from access devices. Entries retain their names while offline. The list shows connection/control state, last seen and the reported app version. A device must connect to the updated API once before it can appear; the server cannot infer an old unnamed phone's model or discover an iPad that has never registered.

Names are stored per account. New entries receive a numbered default when that name already exists. Renaming does not change control ownership. Desktop and foreground mobile sessions refresh the list every five minutes; mobile also refreshes when returning to the foreground. New-device notices are in-app and can be marked reviewed in Settings. This does not send email or push notifications.

An entry represents an authenticated app sign-in or computer credential, rather than a hardware fingerprint. Reconnecting preserves it. A fresh sign-in can create another entry, and users can remove old entries. A desktop access client and its agent host have separate credentials and therefore separate entries. Installation IDs describe presence and never authorize a rename or removal.

Removal confirms the target, revokes its stored credential or Clerk session, closes its room/update connections and leaves a tombstone that rejects unexpired tokens. Clerk removal also revokes that session's Quick Capture, Watch and Live Activity capabilities. Linked reminder registrations are disabled, while a newer sign-in that owns the same push registration is preserved. Existing mobile registrations acquire the link when the updated app registers its device. Other accounts cannot access the entry. Conversations and notes stay on the account; removal cannot erase a device's offline copies. Legacy agent computers sharing an API key show a warning that removing the key also disconnects integrations using it.

## Rollout

The additive `0084_account_devices` and `0085_device_notification_revocation` migrations and API must ship through the normal verified API release before production clients can use this screen. Updated mobile/desktop clients register their names and versions. Updated daemons advertise their version in `computer_hello`; older daemons can register their identity but show Version unknown. The existing presence frame remains capped at 32 entries for older clients; Settings supports up to 100 active sign-ins.

A merge into `dev` is not a production deployment. Native screen acceptance on iPhone, iPad and Android remains a release check; desktop browser tests and mobile type/bundle checks do not establish native rendering.

## Local checks

- `apps/api/src/routes/accountDevices.integration.test.ts` uses disposable PostgreSQL and synthetic accounts. It covers naming, persistence, account isolation, real daemon registration/removal, revocation failures/retries and blocked replacement credentials.
- `apps/desktop/src/accountDevices.test.ts`, `auth.test.ts` and `connection.test.ts` cover request ownership and local sign-in cleanup.
- From `apps/desktop`, `node scripts/devices-check.mjs` exercises the production settings component with synthetic data in headless Chrome. It covers rename failure/retry, removal confirmation/cancel, sign-out clearing and narrow layout.
- Mobile uses the existing type, lint, route-catalog and Android coverage checks, plus Expo platform exports.
