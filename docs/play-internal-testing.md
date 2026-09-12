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

## Automate later uploads

EAS already has the Android signing keystore. As checked on 12 September 2026,
**no Google Service Account Key for Play Store Submissions is assigned**.
To enable automated uploads, create or select a Google service account with
Android Publisher API access, grant it the Play Console permissions needed for
this app's testing releases, and upload its JSON key to EAS Credentials under
**Android → com.lucidity.app → Service Credentials**. Keep the key out of source
control, chat messages, and release notes.

Once configured, `eas submit --platform android --profile production --id BUILD_ID`
uses the existing `submit.production.android.track: internal` setting. The first
upload can also use EAS Submit once the app and credentials exist; manual upload
is an available owner path. Verify the result and rollout status in Play Console.
Do not promote an internal release to production as part of this pilot.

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
> We will connect your Windows PC separately for AI after the guided setup package
> is released; your PC is not needed for the core phone features.

References: [Play testing tracks](https://support.google.com/googleplay/android-developer/answer/9845334)
and [Expo Android submission](https://docs.expo.dev/submit/android/).
