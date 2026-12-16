# Account devices

Settings → Devices on desktop and mobile shows one group per recognized installation. Expand a group to see its individual sign-ins, roles, connection status, last seen, and app versions. A desktop app and its local agent appear together when the app can prove the local computer link. The agent and app still have separate credentials and removal controls. Offline entries keep their names.

Names are stored per account. A recognized installation reuses its saved name. Distinct installations with the same default name get numbered entries. Desktop and foreground mobile sessions refresh the list every five minutes. Mobile also refreshes when returning to the foreground. The new-device notice is raised once for each unreviewed installation. Re-signing in on a recognized installation preserves its review position. Review remains an explicit in-app action.

Recognition requires a private installation proof held in device-only secure storage on mobile or a private local file on desktop and the agent host. The proof travels in request headers and the API stores only its hash. It can group already-authenticated sign-ins on the same account. Public installation IDs, names, and role labels cannot establish membership. Room control and revocation continue to use authenticated sign-ins.

Existing sign-ins join a group when they each present the matching proof. Older inactive rows with only a shared public ID stay visible for review. There is no account-wide backfill or automatic removal. If the last sign-in in a group is removed, a later authenticated sign-in starts a new group and requires review. Removing one sign-in from a group preserves the others.

Removal confirms the target, revokes its stored credential or Clerk session, closes its room/update connections and leaves a tombstone that rejects unexpired tokens. Clerk removal also revokes that session's Quick Capture, Watch and Live Activity capabilities. Linked reminder registrations are disabled, while a newer sign-in that owns the same push registration is preserved. Existing mobile registrations acquire the link when the updated app registers its device. Other accounts cannot access the entry. Conversations and notes stay on the account; removal cannot erase a device's offline copies. Legacy agent computers sharing an API key show a warning that removing the key also disconnects integrations using it.

## Rollout

Ship the additive `0095_device_installation_recognition` migration and API before relying on recognition in production. Updated mobile, desktop and daemon installations send proofs on their next authenticated connections. Clients that cannot present proof continue as independent sign-ins. Same-computer grouping needs both the updated desktop app and the local agent. The existing presence frame remains capped at 32 entries. Settings retains up to 100 active sign-ins, including the individual sign-ins inside groups.

A merge into `dev` is not a production deployment. Native screen acceptance on iPhone, iPad and Android remains a release check; desktop browser tests and mobile type/bundle checks do not establish native rendering.

## Local checks

- `apps/api/src/routes/accountDevices.integration.test.ts` uses disposable PostgreSQL and synthetic accounts. It covers existing duplicates with and without proof, repeat and copied IDs, review position, same-computer proof, daemon registration, account isolation and revocation tombstones.
- `apps/desktop/src/accountDevices.test.ts`, `auth.test.ts` and `connection.test.ts` cover request ownership and local sign-in cleanup.
- From `apps/desktop`, `node scripts/devices-check.mjs` exercises the production settings component with synthetic data in headless Chrome. It covers rename failure/retry, removal confirmation/cancel, sign-out clearing and narrow layout.
- `apps/mobile/lib/devices-screen.test.tsx` exercises independent sign-in removal in the iOS and Android screen components. These checks use synthetic data and do not validate native layout.
