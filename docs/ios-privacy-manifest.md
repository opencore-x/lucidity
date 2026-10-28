# iOS privacy declarations

27 October 2026. `apps/mobile/privacy/ios-privacy.json` is imported by the app
configuration, so clean Expo prebuilds populate the app's PrivacyInfo.xcprivacy.
The signed 0.14.0 (1213) artifact had an empty collected-data array. This change
requires a new native build; an OTA cannot change its privacy manifest.

| Apple category | Collection in this checkout |
| --- | --- |
| Name, Email Address, User ID | Clerk account, public profile/handle, invitations, account identifiers |
| Device ID | Installation/push identifiers, paired-computer and device credentials |
| Contacts | In-app social graph, connections and organization memberships; no address-book permission |
| Emails or Text Messages | Hosted direct messages and standup updates |
| Photos or Videos | Account/profile images and images supplied through sign-in; attached images in relay delivery |
| Other User Content | Tasks/history/comments, project text, goals, generic habits/check-ins, day plans, hosted journal/transcripts, request notes, instruction records |
| Customer Support | Reports, retained evidence, explanations and support requests |
| Product Interaction | Quick-action outcomes, task activity, feature usage/delivery records |
| Search History | Search strings in retained request URLs |
| Performance Data | Request timings and command execution timings |
| Other Diagnostic Data | Request status/errors and command failure/outcome details |

All declared data is linked to the account or installation and used for app
functionality. User ID, Other User Content, Product Interaction, Performance Data
and Other Diagnostic Data also declare Analytics: `command_events` stores
instructions, outcomes, context and timing for the Fast AI review automation to
identify improvements. There is no third-party analytics SDK, but that does not
make first-party improvement records exempt. Tracking is false with no tracking
domains. No advertising purpose is declared.

This inventory covers app-owned collection and must be reconciled with SDK/vendor
practices before submission. Local-only Notes, private-vault Journal, local speech
recognition, and diagnostics kept solely on a user's phone/computer do not become
server collection merely because the app uses them. Transcripts retained on the
server are Other User Content. Audio forwarded for immediate transcription without
service retention is not declared as retained audio. Generic free-form content is
not a dedicated health/fitness or location collection feature. Revisit the inventory
when adding a new collector, retention path, health integration or purpose.

Required-reason API declarations remain the responsibility of the native modules
that use those APIs and their merged manifests. This file adds collection details;
it does not replace their reason codes. Validate the final signed artifact, including
extensions and embedded SDK manifests, before submitting.

The App Store Connect privacy questionnaire is separate and is not updated by this
code change. Reconcile its data types, linking, purposes and tracking with this
inventory and the current public policy. Review the generated Xcode privacy report
and the archived PrivacyInfo.xcprivacy, then verify the uploaded build in App Store
Connect. No App Store Connect answers were changed during local implementation.

References: [Apple data types](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacycollecteddatatypes/nsprivacycollecteddatatype),
[Apple collection and purpose definitions](https://developer.apple.com/app-store/app-privacy-details/),
[Expo privacy configuration](https://docs.expo.dev/guides/apple-privacy/).

Local verification: clean Expo prebuild generated all 13 declared categories with
the expected purposes/linking/tracking and added PrivacyInfo.xcprivacy to the main
app's Xcode Resources phase. A second generation matched the configuration. Expo's
actual manifest merge preserved native required-reason declarations and produced
no duplicate entries when repeated. Final signed-app and App Store Connect checks
remain release steps, not claims made by this source validation.

The fresh unsigned iOS simulator build 0.14.0 (2399) also passed. Its main app's
PrivacyInfo.xcprivacy contains all 13 collection categories and four required-reason
API categories after CocoaPods aggregation. This is not a signed release archive.
