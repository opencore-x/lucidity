# Google Play internal testing

The company pilot uses Play Store installation and updates. APK sharing is no
longer the onboarding route. The app's Android package is `com.lucidity.app`.

## Initial owner setup

1. Create/select Lucidity in Google Play Console. Use the existing company developer
   account. The app's package identity must remain `com.lucidity.app`.
2. Build a signed Android App Bundle with the existing Expo signing key. From
   `apps/mobile`, use `eas build --platform android --profile production`.
   Production uses remote version management and auto-increments the Android
   version code; its default Android output is AAB. The `pilot-android` profile
   produces an APK and must not be used for Play releases.
3. In Play Console, open **Test and release → Testing → Internal testing → Releases**.
   Create the initial release, configure Play App Signing as prompted, upload the
   verified AAB, and add release notes. Complete any console-required setup, review
   the release, and start the internal test rollout.
4. In **Internal testing → Testers**, create/select an email list. Add
   the tester’s Google-account email, select that list for the track, and save.
5. Copy the opt-in link from that page after the release is available. Send this
   link to the tester; do not send APKs or developer-console invitations. The
   tester must open the link using the Google account enrolled in the list,
   choose to join the test, and install from Google Play.

Internal testing is distinct from Play's **Internal app sharing** feature.
Use the testing track for the company's installation/update flow. Release
availability may take time, especially for the first upload; verify the opt-in
page before treating an invitation as ready.

## Manage testers from the terminal

`pnpm play:testers` uses Playwright and the installed Google Chrome. It targets
Lucidity's internal track in the `opencore software` account and the selected
`neucleosoft` email list. Google does not expose individual tester email lists
through its public publishing API.

On macOS, sign in using regular Chrome with the dedicated profile:

```sh
open -na "Google Chrome" --args \
  --user-data-dir="$HOME/.lucidity/browser/play-console" \
  https://play.google.com/console/
```

Use `dev@opencore.in`, select `opencore software`, and open Lucidity's internal
testers page. Quit that Chrome instance with **⌘Q**, without signing out, before
running the CLI. Closing its last window can leave the profile locked by a
background process. The private profile lives at `~/.lucidity/browser/play-console`,
outside the checkout; signing into Chrome's default profile does not populate it.
Repeat this manual login only when the saved session needs renewal.
Other Google accounts can remain signed in. The CLI selects `dev@opencore.in` by
email, so the company account does not need to be the first account in the profile.

`pnpm play:testers login` also opens a browser and verifies access before closing
it, but Google rejected automated sign-in during setup on this Mac. Use the regular
Chrome command above in that case. The CLI must use Chrome's normal credential
store: Playwright's default `--use-mock-keychain` and `--password-store=basic` flags
are excluded so it can reuse a manual login. Do not reintroduce those flags when
opening this profile. Node.js 20+ and Google Chrome are required; the first command
installs the pinned dependency in this tool's own directory without changing the
monorepo dependencies.

Subsequent commands run headlessly:

```sh
pnpm play:testers check tester@example.com
pnpm play:testers add tester@example.com
```

Both print JSON containing membership status and the opt-in link copied from Play
Console. `add` preserves existing members, skips an address already present, and
reloads the saved list to verify the addition. It refuses to edit another account,
app, or an unselected list. It does not send email; send the returned link to the
tester after `present` and `verified` are both true. If a save is interrupted, run
`check` before retrying. Only one command can use the browser profile at a time.

Run `npm test --prefix scripts/play-testers` for browser tests using intercepted
fixture pages, without connecting to Play Console. A live `check` also verifies
the saved login and current Console UI. Browser automation can need maintenance
when Google changes that UI.

Live verification passed on 25 October 2026 with both personal and company accounts
signed in. The CLI found `ankitsejwal@gmail.com` absent, added it while preserving
existing members, and verified it after reloading. A separate CLI session confirmed
the saved membership, and a repeated `add` returned `added: false`. The saved Google
login worked across these restarts without another sign-in. No email was sent.
The seven fixture tests also pass, including both Google account sign-in orders.

## Connect Google Play to Expo once

**Connected and verified on 14 September 2026.** EAS has both the existing Android
signing keystore and the Google Service Account Key for Play Store Submissions
assigned to `com.lucidity.app`. The publishing identity is
`lucidity-play-submit@opencore-lucidity.iam.gserviceaccount.com` in Cloud project
`opencore-lucidity`, with Lucidity-only read and testing-release permissions.
The owner has a verified backup in macOS Keychain under **Lucidity Google Play
submissions**; private key material stays outside source control.

Google API authentication and track access passed. The internal track contains
**0.2.0 (1181)** with release status **completed**. Verification used a temporary
edit that was deleted without changing the release. The first complete EAS
build-and-submit run and a physical Play install/update still need acceptance.

The steps below are for restoring publishing access. Reuse the existing project,
service account, and signing identity; new releases need no credential setup.

1. In [Google Cloud Console](https://console.cloud.google.com/), select the company
   project or create one for Lucidity. Enable **Google Play Android Developer API**
   (`androidpublisher.googleapis.com`). No Play-to-Cloud project linking is needed.
2. Under **IAM & Admin → Service Accounts**, create a publishing service account,
   for example `lucidity-play-submit`. It does not need a Cloud Owner/Editor role.
   Copy its service-account email address.
3. In the existing company **Play Console → Users and permissions**, invite that
   service-account email. Under **App permissions**, add **Lucidity** and grant
   **View app information (read-only)** and **Release apps to testing tracks**.
   This workflow does not require production publishing, financial access, or
   managing tester lists. Keep these grants scoped to this app.
4. In Google Cloud, open the service account's **Keys → Add key → Create new key →
   JSON**. Store the downloaded file outside the repository. Do not paste the key
   into chat, commit it, or add it as an app environment variable.
5. In [Lucidity's Expo project](https://expo.dev/accounts/ankitsejwal/projects/lucidity),
   open **Credentials → Android → com.lucidity.app → Service Credentials** and add
   the JSON as the **Google Service Account Key for Play Store Submissions**.
   It must be assigned to submissions, not just to FCM push notifications.

Alternatively, from `apps/mobile`, run `eas credentials --platform android`,
select `play-internal`, then **Google Service Account → Manage your Google Service
Account Key for Play Store Submissions** to upload/assign the key. Reopen credentials
and confirm that submissions shows the service account instead of **None assigned
yet** before spending another build. A listed key confirms assignment; the first
successful submission will verify Google permissions.

The key authorizes Expo's submission service to upload on our behalf. Android
signing credentials and a browser login to Play Console do not provide this access.
For setup details, see [Expo's service-account guide](https://github.com/expo/fyi/blob/main/creating-google-service-account.md),
[Google API setup](https://developers.google.com/android-publisher/getting_started),
and [Play permission definitions](https://support.google.com/googleplay/android-developer/answer/9844686).

## Release an update with one command

For subsequent releases, use a clean checkout of the reviewed release commit,
install dependencies, and log in with
`eas login` if needed. From the repository root:

```sh
pnpm --filter @lucidity/mobile android:release:internal
```

This runs [the EAS workflow](../apps/mobile/.eas/workflows/play-internal.yml) using
the current local checkout, including uncommitted files if present. It builds a
signed AAB with the `play-internal` profile, inherits the production environment
and automatic remote version-code increment, then submits **that job's build ID**
to `com.lucidity.app`'s **internal** track with release status **completed**. It
waits for completion and reports failure if either job fails. There is no APK
download/upload step. Play can still require processing, review, or outstanding
account/app declarations before testers receive the update.

The Android-only workflow runs when launched. Mobile changes merged to `main`
also trigger the combined [mobile beta release](../.github/workflows/mobile-beta.yml)
after GitHub CI passes; it builds and submits both iOS and Android through EAS.
Run one release at a time and inspect the workflow result before retrying. EAS
does not serialize these manual runs. The current human-readable version remains
in `apps/mobile/package.json`; bump it when a new release should display a new
version. Auto-increment changes the build number only.

If a build succeeds but submission fails, fix the reported credential or Play
Console issue and submit the same build without rebuilding. From `apps/mobile`:

```sh
eas submit --platform android --profile play-internal --id BUILD_ID --wait
```

Replace `BUILD_ID` with the successful build job's ID. If Play already accepted that
version code, inspect its release in Console instead of uploading it again. If
Google says the app is still a draft, finish its initial Console rollout before
using this completed-release profile. The first upload can also use EAS Submit
once the app and credentials exist; manual upload is an available owner path.

Verify the submission and release status in Play Console and test installation or
update from the real opt-in page. A successful build alone is not a successful
upload. Do not promote an internal release to production as part of this pilot.

Wait for EAS submission to finish before inspecting tracks through a new Google
Publishing API edit. Even an inspection that only reads and then deletes its edit
invalidates another open edit owned by the same publishing identity. An overlapping
inspection caused `This Edit has been deleted` during the 0.14.0 submission. Monitor
the active upload with `eas submit:view SUBMISSION_ID --json`; only after it finishes
create an inspection edit, read the track/bundle metadata and delete that edit
without committing. Avoid concurrent Play Console changes too. See
[Google's edit lifecycle](https://developers.google.com/android-publisher/edits).

## Release validation

Before upload, record the source commit, app version, version code, AAB SHA256,
and signing certificate. Run Expo Doctor, review its diagnostics, and keep the
package ID and signing identity consistent with future updates. Verify an actual
Play install and update on Android; previous APK/emulator acceptance does not
prove the Play distribution path.

This change does not publish an OTA update. The existing runtime/channel
limitations are documented in [pilot readiness](pilot-readiness.md).

## Tester message

Replace the placeholder only after verifying the real opt-in page:

> Hi, please join Lucidity's Android pilot: [Play testing opt-in link].
> Open it with your enrolled Google account, join the test, then install from Play Store.
> Sign up in Lucidity with the same email and verify it. Choose **Use Lucidity now**
> to start with tasks and projects. Updates will come through Play Store.
> Please start with sample tasks and send me any confusing screens or errors.
> To add AI later, we can follow the guided Windows setup in the company pilot
> guide together. Your PC is not needed for the core phone features.

References: [Play testing tracks](https://support.google.com/googleplay/android-developer/answer/9845334)
and [Expo Android submission](https://docs.expo.dev/submit/android/).
