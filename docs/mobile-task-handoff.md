# Mobile tasks: session handoff

For Play tester invitations and npm publishing, the [automation handoff](release-automation-handoff.md) records the completed Play CLI live test and remaining npm trusted-publisher setup. These are separate from mobile build and store-submission status below.

## Mobile beta 0.15.0, 28 October 2026

Both platforms are available for internal testing: iOS **0.15.0 (1214)** is `VALID` / `IN_BETA_TESTING`, and Android **0.15.0 (1215)** is `completed` on Play internal, with the signed bundle checksum independently matched. PR #503 is merged and both use source `d7b12851`. iOS uses native runtime `12-icloud-privacy`; Android retains `8-android-chat-artifacts`. Android used local EAS preparation because cloud quota was exhausted. API `ec42e40b` is deployed; daemon/MCP 0.9.6 is installed outside the checkout, and daemon restart/API/relay checks passed. See the [release receipt](mobile-release-2026-10-28.md) for exact IDs, retained artifacts and validation limits. Physical acceptance stays in #527; managed automatic-update activation stays in #524. Do not duplicate completed builds or submissions.

## Mobile beta 0.13.0, 25 October 2026

Both platforms have **0.13.0 (1212)** available for internal testing. App Store Connect confirms `VALID` / `IN_BETA_TESTING`; Google Play confirms `internal` / `completed`, with the uploaded AAB matching the verified checksum. The release combines current main with the compact archive browser and restore toast on local branch `release/mobile-0.13.0`. iOS source is `5b49acb7`; Android source is `84be98b3`, which adds the missing native runtime boundary for the document picker. The branch is not pushed or PR-merged. The first Android build (1211) was canceled and replaced. See the [release receipt](mobile-release-2026-10-25.md) for exact build/submission IDs, artifact checks, source history and device-testing limits. Do not duplicate the completed builds or submissions.

## Mobile beta 0.12.0, 24 October 2026

iOS **0.12.0 (1211)** is available in internal TestFlight (`VALID` / `IN_BETA_TESTING`), and Android **0.12.0 (1210)** is `completed` on Google Play's internal track. Both were built on EAS from clean merged main `166a4469`; the original signed artifacts and independent store status passed verification. The existing `0.12.0` version bump was sufficient. Open PR #475 is outside this release. See the [release receipt](mobile-release-2026-10-24.md) for exact build/submission IDs, retained artifacts, existing Expo Doctor findings and validation limits before creating another build. Physical-device installation remains unverified.

## API hosting, 8 October 2026

The production API and public/sign-in pages now run alongside PowerSync on the existing DigitalOcean host. Render is suspended and retained for rollback; Neon is unchanged. Auth, task uploads and replication, TLS renewal, failed-deployment rollback and the existing Mac daemon's reconnection pass. The phone trial remains limited. The [current sync checkpoint](mobile-sync-design.md) and [API runbook](../infra/api/README.md) supersede the earlier Render hosting notes. Existing #471 stays open for other apps and deployment automation.

## Production sync and beta 0.9.0

Plain projects can now be created and used offline. PR #443 and release PR #446 are merged; hosting #491 and offline-project #492 are complete. Beta profiles enable task sync; the public production profile stays disabled. iOS 0.9.0 (1206) is available in internal TestFlight, with its unchanged EAS artifact verified and App Store state VALID / IN_BETA_TESTING. Android 0.9.0 (1205) is available in Google Play internal testing, independently verified as completed on 8 October after uploading the unchanged verified AAB. Task #493 and the [release receipt](mobile-release-2026-10-06.md) record both releases. Physical-phone use remains limited. Do not duplicate the builds or confuse sync-disabled 0.8.0 with this beta.

## TestFlight 0.8.0, 6 October 2026

Mobile 0.8.0 finished on EAS as iOS build 1205 and Android build 1204 from clean merged source `e75b1251`. Both original signed artifacts passed version, source, configuration and native dependency verification. PR #437 preserved all 127 commits, and the version-only PR #440 is merged. The existing Render API deployment and database migrations succeeded. See the [build receipt](mobile-builds-2026-10-06.md) before creating another build.

The existing iOS 0.8.0 (1205) build is now submitted. EAS submission `b5f26fc9` finished, and App Store Connect confirms `VALID` / `IN_BETA_TESTING` for internal testers. Physical installation remains unverified. Android 0.8.0 (1204) is still built but unsubmitted; Google Play internal testing remains on 0.7.2 (1203).

Tasks #478–486 are complete for implementation, local acceptance, hosted preparation, offline project numbering and builds. Project task UUIDs stay stable while their numbers are assigned after sync. PowerSync hosting and logical replication remain for #471, and task sync is explicitly disabled in both production builds until staged activation. Parent #25 remains open for the wider feature audit.

## Task sheet updates, 5 October 2026

Tasks #474–476 are implemented through `a8c0e0d6`: Lucidity's head mark replaces the task sheet's top-left reload button, a Goal row supports multiple links, and task-description and note editing use readable body type. Lucid opens an explicit handoff: everyday work goes to chat, while coding requires selecting a repository and creates a new persistent worker. The handoff refreshes task access before starting and retains a draft if the worker cannot send.

Local verification passed 423 mobile tests, type checking, brand checks, lint with existing warnings, four iOS fixture scenarios, and Android interaction checks including failed goal saves, offline controls and 1.4 font scale. The fixtures use real mobile components with synthetic data and mocked computer dispatch; live model execution and full-app navigation remain integration checks. The Android audit still reports its existing missing icon mappings, recurrence export and untwinned screens. See the [native screenshots](design-references/lucidity-ui.md) and [fixture instructions](../apps/mobile/scripts/android-task-preview/README.md). These changes await a mobile release; no new EAS build was started.

## Previous release, 4 October 2026

Mobile 0.7.2 is available through TestFlight as build 1204 and Google Play internal testing as build 1203. Both were built on EAS from clean main `4ff4c462`; App Store Connect confirms `VALID` / `IN_BETA_TESTING`, and Google Play confirms the internal release is `completed`. Both signed artifacts and production configurations were verified. Daemon 0.8.0 and the Goals API were already published. See the [4 October release receipt](mobile-release-2026-10-04.md) and [Goals release](goals-release-2026-10-03.md) before starting another build. Physical store updates remain unverified.

## Previous release, 28 September 2026

Mobile 0.6.1 is published to both beta platforms and daemon 0.7.0 is public on npm. Dashboard remains the landing page; Today opens daily planning. The API includes the planning migrations and diagnostics. See the [28 September release receipt](mobile-release-2026-09-28.md) and [remaining session work](task-foundations-worklog.md) before repeating builds or treating the older checkpoints below as current. Fully closed-app server push and exact-occurrence opening passed on the physical iPhone in Lucidity Dev at 22:52 IST. Release-app and physical Android delivery remain unverified; production sending stays off. The paired iPhone passed the saved-toggle, automatic Codex handoff, follow-up, Stop and diagnostics checks through its typed-input handlers. Claude currently reports its weekly limit. The trial remains on; release defaults remain off.

## Cloud release — 21 September 2026

PR #353 and its included Automations PR #351 are merged. Release source is
`45a8f2e62879a7cf79bc0b5ac530f9912c64a1b5`; the production API is live and
authenticated habit colour/icon readback passes. The local daemon is rebuilt
and restarted at **0.4.0**, preserving all six jobs and the paused designer.

Android **0.2.6 (1192)** built successfully on EAS and its Play internal
submission finished successfully. The user subsequently authorized a **local
iOS build and TestFlight submission**, with disk cleanup as needed, to bypass
the exhausted cloud quota. That instruction supersedes the earlier cloud-only
restriction. Production iOS **0.2.6 (1193)** built locally, passed signed-artifact checks,
and its EAS submission finished. App Store Connect confirms **VALID / IN_BETA_TESTING**:
the build is available to internal TestFlight testers. npm **0.4.0** is packaged and verified; publication is the final
step and needs renewed `npm login`. See [the current release receipt](eas-mobile-release-2026-09-21.md)
for live build links and preserved artifacts before starting any duplicate work.

## Local phone integration — 21 September 2026

- `feat/habit-contribution-cards` in `/private/tmp/lucidity-habit-contribution`
  includes main/PR #352 and Dashboard Automations PR #351 (now merged). Merge
  `1ce55077` preserves habit cards, the clock entry point, automation tools and
  computer speech. The main checkout's uncommitted work is untouched.
- The iPhone selected by `luc-ios` has development build 0.2.5 (1310), with the
  combined JavaScript served by Metro on 8081. No additional mobile native
  dependencies were introduced by the Automations merge.
- Local REST API is running on `http://mac-mini.local:3001`. The phone's Lucid
  room deliberately uses `api.lucidity.my`; the rebuilt daemon uses that same
  hosted relay. Its configuration matches the original configuration.
- launchd and `~/.local/bin/lucidity` now run the daemon built in this worktree.
  Keep the worktree and its dependency links while testing. The previous launcher
  and configuration are backed up privately under
  `~/.lucidity/backups/habit-automations-20260921-014933/`.
- All six jobs and their enabled states were preserved. The Deck designer remains
  paused. The rebuilt native helper advertises speech availability; the hosted
  relay advertises both Automations and speech. 162 focused tests, package builds,
  mobile/API type checks and the combined iOS bundle passed.
- After the user explicitly approved the database step on 21 September, migrations
  0041–0043 were applied and verified. The rebuilt local API successfully saves and
  reads back habit colours/icons. Earlier missing-column failures are resolved.

Previous beta release: [EAS release receipt](eas-mobile-release-2026-09-19.md).
The user explicitly authorized EAS after PR #347 merged. Android 0.2.5 (1191)
was built and submitted successfully to Play internal testing. iOS 1191 was
built through EAS local mode after the cloud quota was exhausted; its EAS
submission is queued. Check the receipt before starting another build/upload.

19 September follow-up: [private-vault implementation checkpoint](private-vault-work-checkpoint.md)
tracks Notes content search #452 and private Journal #450. The owner confirmed
#448 complete; dated acceptance notes below must not reopen it.

Earlier local Notes beta build/submission progress (18 September):
[local release checkpoint](local-mobile-release-2026-09-18.md).

Saved at Ankit's request on **16 September 2026** for the next Codex session.
Task numbers below belong to Lucidity project
`019c3705-bee7-7d39-aed8-18bfd0344ae1`. Use `get_task` with that project ID and
task number, or the UUID where provided. Recheck live status before acting.

**18 September Notes/Vault update:** see
[the implementation checkpoint](personal-vault-implementation.md) before resuming.
The shared checkout is now based on main including Card Studio PR #346, on
`feat/icloud-notes-workspace`. The Welcome-only bug was traced to the installed
app's embedded `notesStorage: local`; Metro's iCloud flag did not change it.
A combined SQLite + iCloud native build **0.2.5 (1286)** is installed, with embedded
storage/runtime verified. iOS blocked launching it because the phone was locked;
phone vault discovery is pending unlock. API and Metro run from this checkout.
See the checkpoint's build command and artifact checks before reinstalling.

Earlier reinstall context (superseded by the diagnosis above):
At 09:31 IST, Ankit authorized replacing the iPhone app with the signed iCloud
development build. It is installed and running; full-app Metro/API now run from
this checkout at `mac-mini.local:8081` / `:3001`. Earlier temporary-checkout
servers and the synthetic preview server were stopped. Keep the iCloud flag on
when restarting Metro; see the latest checkpoint for exact state and logs.

Earlier overnight status:
The screen, documents and native backend are implemented and build/visual tests
pass. Ankit moved his vault; read-only hashes are preserved. Device Markdown
round-trip/uninstall proof passed, but new attachment propagation to the Mac is
still unresolved. Main TestFlight is unchanged; validation build flag stays on.
The existing Claude MCP path was repointed and needs a client restart. Journal
feasibility is captured separately in [#450's plan](journal-personal-vault.md).

**Latest design direction:** navigation stays **Notes**. The screen now uses an
expandable file explorer and a Markdown Read/Edit workspace; vault marketing is
deferred. The Notes avatar has been replaced by a right-side file drawer icon;
the drawer also contains the sun/moon theme action. An open note uses a compact,
truncated filename in its header and a lower blurred footer with the full filename
and folder. Read/Edit floats at the bottom right above the footer, with Save
beside it while editing; there is no top control row. Long-press Delete is
implemented for notes in the browser and drawer, with a confirmed native
single-file deletion that preserves folders and attachments. It requires the
new native build installed on 18 September at 16:33. Nested folders, search,
current-file selection and unsaved-draft protection are implemented and tested.
Notes AI is planned separately in **#451**: inline text/paragraph edits and
contextual answers, with a compact prompt instead of the full chat interface.
Reuse input/transport pieces, with Undo and the existing Save action. Ankit delegated this saving
choice to Codex and approved the inline interaction for later implementation.
Read [the AI editor plan](notes-ai-editor.md); it is not implemented.
Journal #450 now has a private-vault implementation and verified migration tooling.
Production rollout and personal migration remain pending; read the active
implementation checkpoint above.
Read [the Notes design review](notes-workspace-design.md) for the current
presentation, skill references, screenshots and simulator validation scope.

## Account blockers are cleared

- **#4 — Apple Developer membership:** completed on 1 September. Paid signing
  supports push and App Groups. Old descriptions saying the account is missing
  are stale.
- **#418 — Google Play setup:** completed. The organization, Lucidity app,
  internal track, and EAS publishing credentials exist.
- **Automated releases are verified:** the 15 September EAS workflow completed
  every job, including both store submissions: Android **0.2.3 (1187)** and iOS
  **0.2.3 (1186)**. These are verified historical releases, not necessarily the
  newest builds.
  [EAS run](https://expo.dev/accounts/ankitsejwal/projects/lucidity/workflows/01a0a4fc-f6e4-706c-a234-ba3e1a54c1ca)
  · [GitHub run](https://github.com/opencore-x/lucidity/actions/runs/34967583800).

## Completed during the task cleanup

| Task | Outcome |
| --- | --- |
| #415 — Ship the first TestFlight build | Completed; first upload and later internal testing verified. |
| #428 — Android release path and first internal-track upload | Completed; full automated build/submission verified. Device acceptance moved to #445. |
| #433 — Move iOS builds to EAS | Completed; cloud build and submission verified. |
| #434 — Set up a TestFlight internal testing group | Completed; internal testing already active. |

Completion evidence is also saved in each task's comments. Do not reopen these
based on their older descriptions.

## Open implementation and acceptance tasks

| Task | Remaining scope |
| --- | --- |
| #405 — Push delivery | APNs credential setup, device-token registration/storage, and delivery for existing notification events. Signing entitlement is unblocked. |
| #363 — Push notifications for new messages | Shared token/send infrastructure, presence-aware delivery, conversation links, dead-token cleanup. |
| #272 — Daemon-to-phone notifications | User-visible push for daemon alerts while the phone app is closed. |
| #39 — Lock Screen Shortcuts | Manual shortcut works; native App Intent/Siri integration remains. Related unnumbered subtask: `019e8a0d-ef96-7539-a323-f9dbdc23e6b0`. |
| #174 — iCloud device spike | Register/prove `iCloud.my.lucidity` and round-trip a note on a real device. |
| #175 — iCloud configuration plugin | Draft exists; enable and validate entitlements and Files integration. In progress. |
| #176 — Native iCloud file module | Implement and validate the production notes backend. |
| #180 — iCloud download/conflict UX | Download placeholders, offline availability and conflicts. |
| #181 — Migrate notes and repoint desktop | Move chosen markdown into the working iCloud vault and repoint desktop/daemon. |
| #320 — Deck and additional cards | In progress; keep open as an ongoing product task. GitHub contribution card exists. Another agent is exploring additional options in Figma first. |
| #45 — Lock Screen widget | Native widget feature; coordinate shared storage with #446. |
| #445 — Physical Android Play installation/update | Verify a real tester's Play install and upgrade/data retention; automation itself is already complete. UUID `01a0a67c-2c3b-7e76-a204-0170c1a1f45b`. |
| #446 — App Groups data sharing for widgets | New separate task for sharing Deck data and selected note previews with native iOS widgets. UUID `01a0a6b4-88a6-7ac2-a05b-be219f6964f1`. |

Also reviewed, but not closed: **#416** (OTA updates still have independent
configuration/device validation work), **#432** (local Xcode signing issue),
and **#435** (headless credentials for the legacy local upload script). Cloud
release success alone does not prove those separate tasks finished.

## Notes, Deck and App Groups decisions

- The current GitHub widget is an **in-app Deck card**. It does not require
  App Groups. #320 and the ongoing Figma work stay open independently.
- Native widgets on the iPhone Home Screen or Lock Screen run as extensions.
  #446 tracks shared data for these extensions; #45 tracks the Lock Screen UI.
- The app already declares **`group.com.lucidity.app`**. No new developer account
  is needed. Shared storage and an actual WidgetKit consumer still need work.
- Notes currently use `apps/mobile/lib/notes/sandboxBackend.ts`, storing markdown
  in the app's private Documents/Lucidity directory.
- Planned **iCloud** storage (`iCloud.my.lucidity`) syncs the notes vault between
  devices. **App Groups** shares data locally between the app and extensions;
  it does not provide device-to-device sync.
- The proposed #446 design keeps the notes backend as the source of truth and
  publishes only selected/pinned note IDs, titles and previews for widgets.
  Do not move the whole vault into App Groups as part of that task.
- No work on the other agent's Figma designs was requested in this session.

## Next-session starting point

Personal vault work resumed on 17 September under **#448**. Read
[personal-vault-implementation.md](personal-vault-implementation.md) for current
implementation checkpoints and the revised AI/privacy, quiet-sync, uninstall
survival, and full-vault migration decisions before resuming notes work.

Ask which open feature Ankit wants to pick up, or follow the new request. Read
the matching task and latest comments. Preserve other agents' working changes.

## TestFlight invitation follow-up — 16 September 2026

- Ankit requested Rakesh as an **internal tester like Preeti**, then explicitly
  chose the **Developer** role. Access stays limited to Lucidity.
- **App Store Connect invitation sent and verified** on 16 September 2026 for
  `rakeshsejwal@gmail.com`. Apple returned HTTP 201; invitation ID
  `3d564469-4ba9-4f9c-8d7a-1ac825d8927c`. Verified role `DEVELOPER`, no
  provisioning access, and exactly one visible app: Lucidity.my (`6809219961`).
- **Next: Rakesh must accept Apple's account invitation.** At verification he
  was still pending, absent from active users and from the internal TestFlight
  tester selector. After acceptance, add him to **Neucleosoft group**
  (`c1fa4594-e7e9-4322-8ab5-306dc2cef2b9`), the internal group containing Preeti,
  and verify the TestFlight invitation/build access. Do not claim this final
  enrollment or installation has happened yet.
- The invitation expires at the API's recorded
  `2026-09-18T14:40:44.133-07:00`; recheck live status rather than resending
  blindly. Invitation acceptance is a separate step from TestFlight enrollment.
- The existing App Store Connect API key supports reads but returned HTTP 403
  for tester creation. No beta tester was created by that failed request.
  The account-holder Chrome session was restored by Ankit and used to send the
  successful, app-scoped user invitation. Use that authorized signed-in session
  for remaining tester administration; do not broaden API-key permissions.
- Read-only inspection found iOS **0.2.4 (1187)** valid and already in internal
  beta testing. The external group had no builds and beta review had not been
  submitted; external review is outside the user's chosen route.
- The temporary read-only inspection/helper script is
  `/private/tmp/lucidity-testflight-access-20260916.mjs`; its `add-tester` mode
  attempted the superseded external route and must not be used for the pending
  internal enrollment. Do not place credentials in this handoff.
# Habit contribution implementation — 21 September 2026

The approved habit contribution design is implemented in a separate `habit-contributions`
Card Studio option; keep the existing `habits` / Daily rhythm deck alongside it. Both use
the same saved habits and check-ins. See [implementation and validation](habit-contribution-cards.md)
for the Figma approval, colour persistence, flip-to-edit behavior and migration/API/mobile
release order. This branch does not deploy the feature. The Automations work and broader
habit-detection/quantified-goal tasks are separate.

Latest owner refinement: reuse the coded GitHub contribution card's front layout and
roomy squares, retain the habit edit back, and add a persistent icon picker alongside
colours. The feature branch includes both main through PR #352 and the still-separate
Automations work. The user subsequently approved shared database migration after
reporting failed habit saves: migrations 0041–0043 are applied and verified. The local
API has been rebuilt and restarted with file watching, and an authenticated save/read
round-trip for colour/icon changes passed. The temporary verification habit was removed;
existing habits and Journal entries were not edited. Do not reapply those migrations.
The latest footer wording is **Mark today / Marked today**, with a checkmark in both
states and a second tap clearing today's check-in.
