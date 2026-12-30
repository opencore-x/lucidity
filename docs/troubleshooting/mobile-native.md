# Mobile native tooling gotchas

Check the installed Expo, React Native and native toolchain versions before reusing a version-specific workaround. Use the [mobile build and OTA runbook](../mobile-ota-updates.md) for distribution.

## Generated projects and dependencies

### A config plugin that adds to `AppTheme` matches on the PARENT too, and a mismatch silently appends a second theme.

`@expo/config-plugins`' `getAppThemeLightNoActionBarGroup()` returns
`{name: 'AppTheme', parent: 'Theme.AppCompat.Light.NoActionBar'}`, this app's generated theme is
`Theme.AppCompat.DayNight.NoActionBar`, and `assignStylesValue` treats a non-match as "not there
yet" and writes a whole new `<style name="AppTheme">`. Nothing complains at prebuild — the file
is written, `expo config` is happy, and the duplicate looks plausible if you read it. It dies
**nine minutes into the Gradle build** at `:app:mergeDebugResources` with `Found item
Style/AppTheme more than one time`, which names `styles.xml` and not the plugin that wrote it, and
`styles.xml` is gitignored generated output so there is no diff to look at. Use
`getAppThemeGroup()`, which matches by name alone. `plugins/withAndroidAccent.js` is the worked
example. Generalise: after adding any `withAndroidStyles`/`withAndroidColors` plugin, `cat` the
generated file before starting a build — the whole cost here is finding out late.

### A config plugin's `require` is NOT covered by the CLI's own dependencies — and the failure surfaces as an unrelated pod's build script dying.

`plugins/withFreeTeamSigning.js` has always
done `require('@expo/config-plugins')` while `@lucidity/mobile` never declared it; under pnpm it
happened to resolve from a hoisted copy. Removing an unrelated dependency (`whisper.rn`) re-linked
the store, the hoisted copy vanished, and the next build failed in **`EXConstants`** with
`PhaseScriptExecution ... Generate app.config for prebuilt Constants.manifest`. Nothing in that
message names the plugin, and `npx expo config` still succeeds from the shell — only the build
script's require stack is strict. The real error (`Cannot find module '@expo/config-plugins'`,
`code: 'INVALID_PLUGIN_IMPORT'`) is buried ~95k lines into the xcodebuild log. Any package a file
in `plugins/` requires must be an explicit devDependency, or an unrelated `pnpm remove` will break
the iOS build months later.

### A pod that depends on an arm64-only pod must repeat its arch settings — CocoaPods does not inherit them.

FluidAudio ships arm64 only and sets `EXCLUDED_ARCHS[sdk=iphonesimulator*]`; our
`ParakeetStt.podspec` didn't, so it tried to build an x86_64 simulator slice and failed with
`could not find module 'FluidAudio' for target 'x86_64-apple-ios-simulator'; found:
arm64-apple-ios-simulator`. That reads like a broken import, not an architecture mismatch. Device
builds are arm64 and never see it, so it only bites in the simulator — and `-destination
'generic/platform=iOS Simulator'` builds every arch, so CI hits it while a local run on a booted
arm64 sim may not. Mirror `ARCHS`/`EXCLUDED_ARCHS` into the dependent pod's `pod_target_xcconfig`.
Related: `pod install` now warns that FluidAudio and react-native-executorch disagree on
`EXCLUDED_ARCHS[sdk=iphonesimulator*]`, so the app target never gets a merged value — it relies on
`ARCHS[sdk=iphonesimulator*] = arm64` instead. Intel Macs cannot run this app in the simulator.

### `ld: framework 'React' not found` means RN's PREBUILT artifact is half-installed, and the recovery has an order you cannot get wrong.

RN 0.86 links React Native core as a prebuilt
`React.xcframework` downloaded per configuration. When that download is incomplete the state is
self-perpetuating, and it presents as four different bugs in sequence — this cost six device
builds on 2026-08-10.

The trigger: `ios/Pods/ReactNativeCore-artifacts/` held only
`reactnative-core-0.86.0-release.tar.gz`. There was no `-debug.tar.gz`, so the
`[RNCore] Replace React Native Core` phase moved the Release framework's contents aside, failed
to extract Debug, and left a `React.framework` holding `Headers/`, `Info.plist` and `Modules/`
with **no binary**. Everything downstream follows from that:

- The link fails with `framework 'React' not found` even though the directory is right there —
  a framework without its binary is not a framework.
- **`replace-rncore-version.js` will not repair it.** It skips when
  `React-Core-prebuilt/.last_build_configuration` equals the configuration being built, *and*
  skips when that file is **absent** on a Debug build ("no previous build detected, but Debug…
  no need to replace"). So the broken tree survives any number of rebuilds, and `pod install`
  doesn't touch it either.
- Once the binary is restored the link succeeds and the app then dies **at launch** with
  `DYLD, Library missing: Library not loaded: @rpath/React.framework/React`. That is a
  *different* failure: `pod install` decides static-vs-dynamic by inspecting the xcframework, so
  a run made while the binary was missing classified the pod static and omitted `React.framework`
  from `Pods-Lucidity-frameworks.sh`. Nothing was copying it into the bundle.

Recovery, in this order — out of order and CocoaPods bakes in the wrong answer:
1. `curl -o ios/Pods/ReactNativeCore-artifacts/reactnative-core-<ver>-debug.tar.gz https://repo1.maven.org/maven2/com/facebook/react/react-native-artifacts/<ver>/react-native-artifacts-<ver>-reactnative-core-debug.tar.gz`
2. `printf 'Release' > ios/Pods/React-Core-prebuilt/.last_build_configuration` — forces the swap
   to actually run on the next Debug build. Deleting the marker does NOT work; see the guard above.
3. Build once (or run the script phase) so the swap restores the binary. Verify:
   `ls ios/Pods/React-Core-prebuilt/React.xcframework/ios-arm64/React.framework/React`
4. **Then** `pod install`. Confirm with
   `grep React.framework "ios/Pods/Target Support Files/Pods-Lucidity/Pods-Lucidity-frameworks.sh"` —
   if it's absent the pod is still classified static and the app will build and crash at launch.
5. Build. Check the bundle, not just the exit code:
   `ls -la <DerivedData>/Build/Products/Debug-iphoneos/Lucidity.app/Frameworks/React.framework/React`

Generalise: hermes-engine and ReactNativeDependencies use the identical mechanism, so check that
each has BOTH tarballs before assuming the problem is React. And a green `** BUILD SUCCEEDED **`
proves nothing here — the failure moved to launch, so assert on the embedded binary.

The same missing tarball has a *mild* form, and it is worth telling them apart before doing any of
the above. On 2026-08-12 the identical trigger (only `-release.tar.gz` present) failed as
`tar: …/reactnative-core-0.86.0-debug.tar.gz: m: No such file or directory` followed by
`tar extraction failed with exit code 1` — that garbled `m:` is just tar reporting a path that
isn't there. `replace-rncore-version.js` extracts to a temp dir and verifies `module.modulemap`
*before* it removes anything from `React-Core-prebuilt`, so the failure landed with the
xcframework fully intact and recovery was step 1 alone — download, re-run the build, done. **Check
which form you have before starting:** `ls React-Core-prebuilt/React.xcframework/ios-arm64/React.framework/React`.
Binary present means you only need the download; binary missing is the destructive form and needs
the full five steps.

Two corrections to step 2 while you're here. `pod install` **does** touch this tree — `rncore.rb`
installs the pod from the *debug* artifact by default (line ~144), so it re-extracts the Debug
slice and deletes `.last_build_configuration` along the way. An absent marker is therefore not
automatically the stuck state the guard describes: absent + on-disk slice already Debug is
consistent, and the script skipping the swap is the right answer. Don't write the marker back
without checking what's actually installed. Identify the slice by size rather than by inspecting
symbols — `nm`/`otool` show no `__debug` sections in either configuration (dSYMs are separate and
`@@download_dsyms` is off), so that test proves nothing. Compare bytes against the tarball instead:
`tar -tvf ReactNativeCore-artifacts/reactnative-core-<ver>-debug.tar.gz | grep 'ios-arm64/React.framework/React$'`
and match it to the installed file. On 0.86.0 the arm64 Debug binary is 68,403,656 bytes against
Release's 12,014,192 — roughly 5.7x, so the sizes are never ambiguous.

### `Build input file cannot be found` naming a `.pnpm/<pkg>@<old-version>_<hash>/` path means `Podfile.lock` is stale, and `expo run:ios` will NOT notice.

Bumping a native dependency in
`package.json` changes its pnpm content-hash directory, so the path CocoaPods baked into the Pods
project months ago no longer exists — Xcode then lists every source file in the pod as missing,
which reads as a corrupt or half-installed package rather than a version bump. Hit on 2026-08-12
after worklets went 0.10.0 → 0.10.3 (the crash fix): `Podfile.lock` still said `RNWorklets
(0.10.0)` / `RNReanimated (4.5.0)` while `node_modules` had 0.10.3 / 4.5.3. The trap is that Expo
only re-runs `pod install` when the **Podfile** changes, and a dependency bump doesn't touch it —
`pnpm install` and `expo run:ios` both complete happily and the staleness is invisible until the
compile step. Fix is `pod install` in `apps/mobile/ios`. Diagnose by comparing the two directly:
`node -p "require('./apps/mobile/node_modules/<pkg>/package.json').version"` against
`grep '<Pod> (' apps/mobile/ios/Podfile.lock`. Related but different failure: the same drift
*after* a successful pod install shows up as a launch crash, not a build error — see the faulting
thread gotcha above.

### A bare `ios/` in `.gitignore` matches at EVERY depth, so hand-written native module source never gets committed — and nothing warns you.

`apps/mobile/.gitignore` had `ios/` under a
"generated by expo prebuild" heading, which also swallowed `modules/parakeet-stt/ios/`: the whole
hand-written STT module (recognizer, Expo bridge, podspec). Three sessions of work lived only on
one disk, in a linked worktree, which archiving deletes. There is no symptom to notice —
`git status` is clean *because* the files are ignored, the app builds fine since the files are
right there, and Claude Code's checkpoints honour `.gitignore` too, so they hold no copy either
(`git ls-tree` on a checkpoint's `worktree-tree` confirms it). A handoff doc had even recorded
"everything is committed; nothing is uncommitted". Anchor the prebuild patterns as `/ios/` and
`/android/`. Generalise: when a name is both *generated output* somewhere and a *normal directory
name* elsewhere, anchor the pattern — and run `git ls-files <dir>` on anything you hand-wrote
under a path you didn't create. Trusting `git status` to tell you is the trap.

### Mobile `check-types` can fail on route errors that CI never sees.

`apps/mobile/.expo/types/router.d.ts` is generated when Expo starts and is ignored by Git. After a large pull it still lists the old routes, so every `router.push` to a newer screen fails with a wall of literal union members. On 10 October it produced 13 errors on lines nobody had touched, and a 14th for a route added that day. A fresh checkout has no such file and the routes are plain strings, which is why the same code passes on EAS. Start Expo once to regenerate it, or move the file aside before a release check.

## Crash reports, emulators and audio

### A docs page and a HuggingFace repo both outlive the support they describe — check `node_modules`.

Two separate sessions wrote a whole build spec around running Moonshine on
`react-native-executorch`, on the strength of the docs site plus the still-live
`software-mansion/react-native-executorch-moonshine-tiny` HF repo. Moonshine was removed from
that library in Sept 2025 (upstream PR #574, "in favor of Whisper"); the HF weights are an
orphan that now fails at runtime with `Forward pass failed during encoding, error code: 16`.
The package tells the truth in seconds: `models.speech_to_text` lists six Whisper entries,
`SpeechToTextModelName` is a closed union, and `SpeechToTextModule` calls
`global.loadSpeechToText('whisper', ...)` with the architecture hardcoded — the native
`SpeechToText.cpp` throws `"Invalid model name"` on anything else, and ships only a `whisper/`
directory. Generalise it: before planning against a model or backend, grep the installed
package for the name and read the type union, because a vendor deletes support long before
they delete the artifacts that advertise it. (The destination survived — Moonshine itself is
alive and MIT at `moonshine-ai/moonshine` — but it needs our own native module, which is a
completely different piece of work than the one that was spec'd.)

### Expo's `Exception(name:description:code:)` arrives in JS as "undefined reason" — the `description` is dropped.

The string JS receives is built from `reason`, an `open var` whose
base implementation returns the literal `"undefined reason"`; that initializer sets a *separate*
`description` property and never touches `reason`. So a diagnostic naming the bytes on disk and
the underlying CoreML error reached the phone as `ERR_MODEL_UNUSABLE: undefined reason` — blind
debugging in exactly the situation with nothing else to go on, and it cost a day on #351. The
`code` does get through, so it looks half-working and reads as a message-formatting nit rather
than total loss of the payload. Fix is a real subclass overriding `reason` (and `code`, if you
want it independent of the class name):
`final class Foo: Exception, @unchecked Sendable { override var reason: String { detail } }`.
`expo-modules-core/ios/Core/Exceptions/Exception.swift` is 60 lines and settles it.

### The phone's real crash reports are pullable over the network — you do NOT need Xcode's GUI, a Sentry, or the phone in your hand.

This is the first thing to reach for when the app "just
vanishes", and two sessions' worth of guessing was spent not knowing it existed. With the device
paired (`xcrun devicectl list devices`):

    xcrun devicectl device info files --device <UDID> --domain-type systemCrashLogs
    xcrun devicectl device copy from --device <UDID> --domain-type systemCrashLogs \
      --source Lucidity-<ts>.ips --destination /tmp/x.ips

`.ips` files are JSON after the first line, so `tail -n +2 f.ips | jq '.exception, .termination'`
and `jq '.faultingThread as $t | .threads[$t].frames[]'` give the faulting stack directly. The
same `copy from` with `--domain-type appDataContainer --domain-identifier com.lucidity.app` (`.dev` for a development build) pulls
the app's Documents — which is how you get `lucid-flight-recorder.json` and `lucid-sessions.json`
off the phone without touching the UI. Note `log stream --device` is GONE on modern macOS (iOS 17+
moved to CoreDevice), so don't waste time on it. Also note the crash logs are named for the
process (`Lucidity-*.ips`), while an out-of-memory kill is a *separate* `JetsamEvent-*.ips` — if
you only see the latter, you're chasing memory, not a bug. **The device must be UNLOCKED**, or the
developer disk image won't mount and everything above dies with `CoreDeviceError 12040` — which
also fails an `expo run:ios --device` at "Planning build" with `Timed out waiting for all
destinations`, reading like a broken pairing or a bad UDID rather than a locked phone. Two builds
were lost to that. `xcrun devicectl device info lockState` settles it: `passcodeRequired: true`
means locked, and the field really does flip. Running crash triage is tracked in #260.

### Read the faulting THREAD NAME before the symbols — it splits the crash classes faster.

`com.facebook.react.runtime.JavaScript` is JS/worklets, `com.apple.root.user-initiated-qos.cooperative`
is Swift concurrency (so: our native modules). Two crashes that both live in
`JSIWorkletsModuleProxy::toOptimizedObject` are still not the same bug — `$_23` + a
`jsi::Value::getObject` assert is the 0.10.0 use-after-free above, while `$_12` + `getString` is a
**JS/native version mismatch**: pods built against one worklets/Reanimated and the JS bundle
built from another. That one crashes on *every* launch rather than intermittently, which is the
tell. It is not a code bug — it's `node_modules` never reinstalled after a version bump landed, so
check `ios/Podfile.lock` against the installed `node_modules` versions before debugging anything.
`pnpm install` in the checkout you're building from is the whole fix.

### A guard placed before an `await` is not a guard.

`ParakeetRecognizer.start()` checked
`isRecording` and then hit two suspension points (`manager.reset()`, `setPartialCallback`) before
assigning the `continuation` that `isRecording` actually reads — and the class is a `final class`,
not an actor, so nothing serialised it. Two overlapping starts therefore both cleared the check and
both called `installTap(onBus: 0)`. AVFAudio raises an **ObjC `NSException`** on the second tap of a
bus, and Swift cannot catch that: it goes straight to `std::terminate`, so the process is gone with
no JS error, nothing in the flight recorder, and a faulting thread nowhere near the JS runtime. It
needs a mic tap to land inside the window, so it presents as "voice crashes sometimes". Claim the
capture under the lock *before* the first `await`, and clear it under that same lock in teardown —
an unlocked write races the very flag the claim depends on. Generalise: in any `async` Swift, state
read for a mutual-exclusion decision must be claimed atomically before the first suspension point,
not merely tested. Fixed in `c687483`, and ported to the public `expo-parakeet-stt` the same day,
3 August 2026 (`2ea99a5` there, #381).

### "The app crashes on the Code chat screen after a message" was NOT our code — it is `react-native-worklets` 0.10.0, and 0.10.1 fixes it.

Symptom: the app disappears intermittently,
most often right after sending, with nothing in the flight recorder but a turn stuck at
`streaming` and no terminal state. The crash is a use-after-free in the `scheduleOnRN` /
`runOnJS` delivery path — the JS function backing a remote function is released before the
scheduled task calls it. Faulting frame is
`worklets::JSIWorkletsModuleProxy::toOptimizedObject(...)::$_23`, on the
`com.facebook.react.runtime.JavaScript` thread. In Release it is `EXC_BAD_ACCESS` /
`KERN_INVALID_ADDRESS at 0x11`; in Debug the same bug aborts earlier in
`jsi::Value::getObject` — so **the two signal types are one bug, don't chase them separately**.
Upstream is software-mansion/react-native-reanimated#9751 (fixed) and #9776 (dup). It is *not*
Bundle-Mode-specific, despite every early report saying so. We landed on 0.10.0 in the SDK 57
upgrade (`bdad17b`, 2026-07-29) and the first crash carrying this signature is dated 2026-07-30 —
so date the pin before assuming an older crash is the same bug. To check which side of the fix a
checkout is on, grep `Common/cpp/worklets/SharedItems/SerializableRemoteFunction.cpp`: the broken
0.10.0 looks the function up in a `__remoteFunctionRegistry` whose entry is deleted
asynchronously, while 0.10.1+ reverts to holding it directly (`return jsi::Value(rt, *function_)`,
the same shape 0.8.3 had). Reanimated 4.5.0 peers
`react-native-worklets: 0.10.x`, so bumping worklets alone to `0.10.1` is a drop-in — no
Reanimated change required. Related trap: 4.5.0 also invoked `withTiming`/`withSpring` completion
callbacks **twice** (once `finished: true`, then `false`), fixed in Reanimated 4.5.1 — so a
`runOnJS` inside a completion callback fired twice and made this crash easier to hit.

### The flight recorder cannot see a crash, and reads as a network fault when one happens.

It is
a *delivery* recorder: it answers "did the prompt reach the Mac and did the reply come back", and
`apps/daemon/src/room/incidents.ts` has no crash class, so a turn the app died during gets filed
as `inbound-loss` or `pending` — blaming the socket for a segfault. Two structural reasons it
can't do better: the save is debounced 800ms (`apps/mobile/lib/flightRecorderStore.ts`) and there
is no crash-time flush, and every incident-shipping path needs the JS thread alive and the socket
up. There is also **no** global JS error handler anywhere (`ErrorUtils.setGlobalHandler` appears
zero times; `"main"` is `expo-router/entry`, so there is no pre-React file to install one in) and
the only React error boundary is expo-router's default at `apps/mobile/app/_layout.tsx` — no
per-screen boundary, and it persists nothing. So: **a turn stranded at `streaming` with no
terminal transition and no relaunch `pull` is the app having died, not the network.** That
absence is the only crash signal the ledger carries today.

### `adb shell input text` reloads a React Native dev build if the string contains two "r"s.

`input` injects raw key events and `DoubleTapReloadRecognizer` reloads on two `KEYCODE_R` inside
200ms whenever an EditText does NOT have focus. So a tap that missed its field does not fail
quietly, it restarts the app, and the symptom is a white screen a few seconds later that reads
like a crash. Two more traps in the same job: `uiautomator dump` covers the app window only, so
once the soft keyboard is up a tap aimed at a field underneath lands on a keyboard key instead
(that is how a password ended up appended to an email address with a stray "v" between them),
and BACK closes a bottom sheet rather than the keyboard. `scripts/dev-signin.sh <email>` exists
so none of this has to be driven by hand: it mints a Clerk sign-in token and deep-links it in.

### The emulator boots from a snapshot, so app state can silently rewind.

`adb shell pm list
packages` coming back empty is not a failed install — it is a quickboot snapshot taken before
the install being restored over it. Boot with `-no-snapshot` so writes land in
`userdata-qemu.img`, and take a named snapshot of a good state (`adb emu avd snapshot save
signed-in`) so it can be restored in seconds instead of signing in again.

### `idb ui text` into an iOS dev build with nothing focused reloads the app, and the reload can crash it.

Same trap as the adb one below: two "r"s reach React Native's reload shortcut when no
field has focus. On 2026-09-25 a typed instruction missed its prompt, the app reloaded, and the
reload raced a SwiftUI view mount and died in `ExpoFabricView.injectInitializer`
(`EXC_BREAKPOINT`, `_assertionFailure`), which reads as a crash in whatever you were testing. A
JS edit that forces a full reload (a hook, not a component) crashes it the same way. Confirm the
field exists (for an alert, find its `Go` button in `describe-all`) before typing, and relaunch
rather than hot-reload after editing hooks mid-test.

### A Kokoro sentence that fails in under 100ms was refused by React state, not by the audio.

Symptom: `[kokoro] synth failed twice, skipping sentence: The model is currently generating`, or
a voice-diag capture alternating ok, fail, ok, fail. An earlier session read that pattern as
"executorch can't synthesize while a clip plays" and made `speaker.ts` fully serial, so replies
paused between sentences for months. That was wrong. `useTextToSpeech` guards `forward()` with its
`isGenerating` React state, which clears only when the hook re-renders, so a pass started right
after another resolves is refused no matter what is playing. Two passes started together are worse:
the running one dies natively (`[Kokoro::Synthesizer] Failed to execute method forward`), and on the
iPhone 14 Pro a probe of that case never settled at all. Measured on 2026-09-26 with the real model
in the simulator: back-to-back refused, queued fine, and a pass during a 3.8s clip took 753ms and
succeeded. Every pass now goes through `lib/voice/tts/oneAtATime.ts`, the launch warm-up included, and both
speaking loops synthesize the next sentence while the current one plays (the second sentence of the
voice preview started 1ms after the first ended, against 540ms of synthesis that used to be a
pause). Never call `ttsRef.current.forward` directly.
