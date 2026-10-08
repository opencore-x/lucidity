# Company pilot readiness: 0.2.0

Historical assessment of the September pilot. For current public-release blockers, use [the 9 October assessment](app-store-readiness-2026-10-09.md) and Lucidity #460. Account setup, production Clerk, release automation, OTA and iPhone reminders have progressed since this report.

Assessment as of **12 September 2026**: ready for **3–5 supervised volunteers
using disposable projects**, with Android and Windows receiving first priority.
It is not yet ready to be the company's primary task tracker. Use the
[teammate guide](company-pilot.md) for installation and the first session.

## Released and verified

| Area                            | Evidence                                                                                                                                                                                                                                                                                                                  | Limit of that evidence                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Optional computer experience    | [PR #323](https://github.com/opencore-x/lucidity/pull/323) merged; 692 tests and native iOS/Android core acceptance passed during implementation.                                                                                                                                                                         | These earlier native checks are distinct from acceptance of release build 1180.                            |
| Public computer package         | [npm 0.2.0](https://www.npmjs.com/package/@opencorelabs/lucidity) published; registry integrity matched the tested archive. Fresh-cache global registry installation passed.                                                                                                                                              | This proves distribution and startup, not every machine's provider login or network setup.                 |
| Windows, macOS, Linux packaging | [Six global/local installation jobs](https://github.com/opencore-x/lucidity/actions/runs/34528853962) passed with the same archive: CLI, libraries/assets, correct native provider binaries, Codex RPC, and both MCP entry points exposing 32 tools.                                                                      | CI did not run authenticated inference or pair a physical Windows PC with Android.                         |
| Installed Mac daemon            | Published 0.2.0 running under Node 22; service health, hosted relay, and one live Claude subscription prompt passed. Existing configuration was preserved.                                                                                                                                                                | No inference allowance guarantee; this is one Mac and provider session.                                    |
| Android 0.2.0 (1180)            | Signed standalone APK installed on a fresh emulator. Email/password login and verification, skipped computer setup, project/task creation, task completion, and task deletion passed. Hosted API reads independently confirmed persistence and deletion; no app crash was recorded. Disposable account/data were removed. | Physical Android, journal CRUD in this exact build, and two-account collaboration remain unchecked.        |
| iOS 0.2.0 (1180)                | Signed IPA inspected for version/build, iPhone/iPad support, and App Store provisioning. Upload completed; Apple processing was `VALID` and internal TestFlight state `IN_BETA_TESTING`.                                                                                                                                  | This exact IPA has not been run on a physical iPhone or iPad. External beta review has not been submitted. |
| Native runtime fix              | [PR #327](https://github.com/opencore-x/lucidity/pull/327) merged; Expo 57.0.21 / RN 0.86.3 use fixed Hermes V1 250829098.0.17. [Repository CI](https://github.com/opencore-x/lucidity/actions/runs/34531684494), types, lint, and production exports passed.                                                             | Expo Doctor is 18/21, with three diagnostics described below.                                              |

Both mobile binaries were built from
`1f11ff8ed796d97d68ad88516fb5afe62b3c5fda`, merged through PR #327 as
`dc7bca875e4b8c041d2373e0d2f024163e280e88`. Release preparation and packaging
fixes in PRs #324–#326 are also merged. The APK remains historical validation evidence.

**Play distribution update, 14 September 2026:** Android **0.2.0 (1181)** is live
on the internal track. Google API access verified its `completed` release status;
the temporary verification edit was deleted without changing the release. Its
signed AAB was built from `e38a9f0645a12dc08f80848112f283784a5953ab` and validated
before upload. EAS now has the dedicated Google publishing key assigned to
`com.lucidity.app`, and the owner has a verified Keychain backup. These checks do
not yet prove a full automated EAS submission or a physical Play install/update.

## First real-device session

Record actual results in this table; do not mark a row passed from source review
or a different platform's success.

| Check                                                                                                    | Device / account setup                               | Current result                               |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------- |
| Install, ordinary signup, verification, skip computer; task/project/journal create, reopen, edit, delete | Physical Android, no computer                        | Pending                                      |
| npm install, own provider login, computer ready, streamed reply and cancellation                         | Windows PC + Android, same Lucidity account          | Pending                                      |
| PC sleep/terminal close; core tasks still work, draft preserved; wake/restart and explicitly send        | Windows PC + Android                                 | Pending                                      |
| Disconnect during response/approval; reconnect without duplicate execution or silent replay              | Windows PC + Android                                 | Pending                                      |
| Login and core CRUD, Mac pairing, background/foreground recovery                                         | Physical iPhone + Mac                                | Pending                                      |
| Login, same-account data, landscape/portrait layout, keyboard, chat                                      | Physical iPad + Mac                                  | Pending                                      |
| Camera/microphone permission denied and granted; network recovery                                        | Each physical phone/tablet                           | Pending                                      |
| Second client observes a turn, explicit takeover, sign-out clears account-scoped state                   | Two devices on one account, then a different account | Pending                                      |
| Private/shared project visibility, invitation acceptance, editor/viewer limits, membership removal       | Two ordinary accounts, including Android             | Pending; Android sharing controls incomplete |

## Required before ongoing company work

1. **Move authentication to a production Clerk instance.** Current hosted API and
   mobile release configuration use development authentication. Clerk explicitly
   excludes development instances from production workloads and does not transfer
   their users automatically between instances. Coordinate API/mobile keys,
   domains, sign-in methods, and fresh onboarding or an explicit identity/data
   migration. Verify existing ownership and memberships after the transition.
   [Clerk environment guidance](https://clerk.com/docs/guides/development/managing-environments).
2. **Finish the Android workflows the team needs.** The
   [Android task editor](../apps/mobile/components/TaskSheet/GlobalTaskSheet.android.tsx)
   edits title, description, and status and supports deletion; it lacks assignee,
   due date, priority, recurrence, milestone/project selection, comments, and
   subtask creation controls. The
   [Android project editor](../apps/mobile/components/ProjectSheet/GlobalProjectSheet.android.tsx)
   lacks visibility, invitation, and member controls present on iOS. Complete the
   fields needed for company work and pass the two-account sharing check above.
3. **Pass the real-device matrix.** Prioritize Windows-to-Android provider
   execution, then the owner's iPhone and iPad. Investigate any lost data,
   cross-account visibility, duplicate execution, or repeatable launch crash
   before expanding the pilot. Windows CI is not a substitute for this check.
4. **Confirm operational recovery.** Name an owner for failures and verify the
   database backup/restore procedure, service monitoring, and recovery after an
   API restart. Those operations were not validated by this release. The current
   relay requires a single API instance; confirm hosting matches that constraint
   before increasing traffic or changing instance count.

## Distribution and later maintenance

- **Android access:** use Google Play internal testing for new testers and updates.
  Release 1181 is live and Expo signing/publishing credentials are connected.
  Enroll testers and validate installation through the opt-in link. Future releases
  use `pnpm --filter @lucidity/mobile android:release:internal`; verify the first
  full build-and-submit run and a physical update. See [Play setup](play-internal-testing.md).
  Do not send APKs as the onboarding route.
- **Guided computer/MCP setup:** implemented and validated for Claude Code/Codex,
  including Windows/macOS/Linux local/global installation checks. The hosted
  approval page is live at `lucidity.my`. These commands are included in npm
  0.3.0; upgrade from the earlier 0.2.0 package using the [pilot guide](company-pilot.md).
- **Apple access:** internal TestFlight is ready. For colleagues without an
  App Store Connect tester role, set up an external group, supply beta review
  information, submit build 1180 for review, and then distribute access. Apple's
  first external build requires beta review.
  [Apple external testing instructions](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers).
  No new groups, invitations, or external-review submission were made during this
  release.
- **Windows convenience:** a background service/installer remains future work.
  The foreground agent is sufficient for guided sessions; everyday availability
  currently depends on keeping a terminal and the computer awake.
- **Expo maintenance:** resolve the remaining Doctor diagnostics: local `eas-cli`
  dependency, direct `@expo/config-plugins` dependency, and other SDK patch-version
  alignment. The Hermes memory regression and duplicate native modules were
  resolved before building 1180.
- **Before any OTA release:** review update compatibility. The current
  [app config](../apps/mobile/app.config.ts) still uses manual `runtimeVersion: '1'`
  despite the native runtime upgrade. Production/pilot
  [EAS profiles](../apps/mobile/eas.json) specify no update channel; the inspected
  iOS 1180 binary likewise contains no channel request header. No OTA was published
  as part of this release. Establish a new native runtime version and deliberate
  channel mapping before distributing future updates; do not assume old binaries
  can run JavaScript built for the new native dependencies.
  [Expo runtime compatibility guidance](https://docs.expo.dev/eas-update/runtime-versions/).

## Release references

- [Android 1180 build and APK](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/168bf790-b9bf-4ed2-9018-86ad8af6dffa)
- [iOS 1180 build](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/3d4c1691-7ab5-4f80-b058-3cbf89898dc4)
- [Completed iOS submission](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/d4e21a82-6f30-4869-8439-711d2742d3bb)

For an artifact obtained outside those build pages, compare its digest:

```text
Lucidity-0.2.0-1180.apk
SHA256 d68b3b5f0bfc3760c1d35824466706db71cddbebf1afff74340a4ee023314eea

Lucidity-0.2.0-1180.ipa
SHA256 0a1f60cfd7c33236e6c5fae76d13cf744110c16349b880d193fad39c50b8d0a7

@opencorelabs/lucidity@0.2.0 npm dist.integrity
sha512-oQqfMEHDvSoitqQBos0He5g5QM6bRMFwmJlPl5piGZPkGT+/yyUHL6BD8Mp2bn9yoUsi4YJLdZ4JVpcZPbxvaA==
```

Builds 1178 and 1179 are superseded. Detailed local acceptance logs and screenshots
were retained by the release owner; they are not committed because they can
contain account-specific diagnostics. This page is a dated release record, not
a live service-health dashboard.
