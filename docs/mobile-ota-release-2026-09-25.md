# Beta OTA release — 25 September 2026

Published both platforms from `aa017cff696a35241ee2f117db58cee8971ec03f`
after the user requested immediate OTA delivery. The `beta` channel points to
the active `beta` update branch. Tracked source was clean; the pre-existing
untracked `.pnpm-store/` was preserved (EAS marks the checkout with `*`).

| Platform | Published (UTC) | Runtime | Update group |
| --- | --- | --- | --- |
| iOS | 05:46:45 | `7-icloud-journal-watch-capture` | [acd75149](https://expo.dev/accounts/ankitsejwal/projects/lucidity/updates/acd75149-3c8b-408e-b9b3-d917337844ea) |
| Android | 05:49:56 | `3` | [e3f26c31](https://expo.dev/accounts/ankitsejwal/projects/lucidity/updates/e3f26c31-ef61-461e-b51d-482b67596620) |

iOS update ID: `01a0d71a-1315-7dcd-a214-a16223c2c726`.
Android update ID: `01a0d71c-fc4d-7160-b73c-cbb73756ece9`.

## Included changes and verification

- Command hints and notices sit above the composer; the attachment menu no
  longer contains commands.
- Queued messages use compact Edit, Delete and send-arrow controls, with
  acknowledged cancellation before editing.
- Project creation uses supported React Native cancellation, keeps progress
  in the creation input, and displays confirmed projects immediately. Offline
  or failed requests retain their text behind a compact notice.
- Focused tests, mobile type checks and iOS simulator checks passed during
  implementation. Both production OTA exports and publications succeeded.
- EAS update metadata confirms the exact source commit, platform and runtime.
  Requests to the actual update endpoint using each installed runtime and the
  `beta` channel return the new update IDs, production API configuration,
  iCloud Notes on iOS and local Notes on Android. Device adoption is not yet
  confirmed by this release check.
- The separate daemon 0.4.2 activation receipt confirms successful activation
  at 04:24:18 UTC, healthy with configuration and all seven jobs preserved.

## What testers see

Settings continues to show `0.2.8`; it does not display an OTA revision.
TestFlight build 1195 and Play internal build 1194 remain unchanged.
Fully launch Lucidity online to download the update, then fully close and
reopen it to apply. An already-running chat is not forcibly reloaded.

See [the OTA release workflow](mobile-ota-updates.md) for platform-specific
publishing and rollback instructions. These updates do not target the public
`production` channel, and no Git push was performed for this release.
