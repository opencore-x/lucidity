# Android speech probe

A standalone diagnostic app for Lucidity tasks **#462** (Kokoro) and **#444**
(Parakeet). It exercises the published `audio.soniqo:speech:0.0.22` Android SDK
on ARM64 with ONNX CPU inference. It has no Lucidity account or microphone access.
The production adapter is now being integrated under `apps/mobile/modules/parakeet-stt-android`; app validation is in progress; see the current checkpoint below.

This evaluates the SDK's **Parakeet EOU 120M INT8** and **Kokoro short-turn**
exports. It does **not** test Lucidity's existing React Native ExecuTorch Kokoro
path. That remains a separate integration check. The React Native harness below exercises the actual provider when a full APK is available.

## Run locally

Requires Python 3, Java 17+, an Android SDK with `adb`/`emulator` on PATH, and an
ARM64 Android device or AVD (API 26+). The build uses Gradle 9.7.1, AGP 9.3.2 and
compile SDK 37. Android SDK packages may be downloaded by Gradle if their
licenses have already been accepted. The wrapper checks the Gradle ZIP hash.

From the repository root, start the existing AVD in a separate terminal:

```sh
emulator -avd Medium_Phone_API_36.1 -no-snapshot -no-boot-anim \
  -gpu swiftshader_indirect -memory 4096 -cores 4
```

Use the AVD name from `emulator -list-avds` and serial from `adb devices` on other
machines. Wait for it to boot, then:

```sh
python3 spikes/android-speech/run.py --serial emulator-5554
```

The runner builds and installs this separate debug APK, starts the checks and
saves artifacts under `.context/android-speech-<timestamp>/`. It exits nonzero
for a failed check, timeout or process crash. First execution downloads model
assets from the SDK's Hugging Face repositories. On 26 September the SDK initially
estimated 495 MB; the actual completed cache was 330,179,476 bytes. Set `JAVA_HOME` and
`ANDROID_HOME` as needed; the runner also recognizes Homebrew Java 17 and the
usual macOS Android SDK path.

After the initial download, repeat with emulator networking disabled:

```sh
python3 spikes/android-speech/run.py --serial emulator-5554 --skip-build --offline
```

`--offline` disables emulator Wi-Fi and mobile data and restores their prior
states in `finally`. It also saves `connectivity-offline.txt` to verify that no
default network remained. It refuses to change radios on a physical phone.
The default timeout is 20 minutes including download; `--timeout` accepts seconds.
The app can also be launched manually and run with its button.

## Checks and artifacts

- Download and load the exact named STT/TTS models; record every cached file's
  SHA-256 and size. The SDK dependency is pinned, but upstream download URLs
  currently use `main`. Saved hashes identify the tested assets; this is not
  yet Lucidity's immutable, verified production model manifest.
- Synthesize “Hello. This is Lucidity on Android.” twice with `af_heart`.
  Require 24 kHz PCM16, at least 100 ms of audio and nonzero signal above a small
  RMS threshold. Save `kokoro-1.wav` and `kokoro-2.wav`. These checks detect empty
  or silent output; listening/quality evaluation is separate.
- Feed a 4.122-second prerecorded English sentence in 512-sample chunks at
  16 kHz, paced approximately in real time, followed by two seconds of silence.
  Require nonempty partials, one final within 60 seconds and at least six of
  eight expected keywords. Run twice using the same loaded pipeline and
  independent start/stop sessions. Observe duplicate finals for another 350 ms.
- Save `report.json` (text, partials, timings, model hashes, device fingerprint,
  sampled process PSS), `logcat.txt` and `screenshot.png`. PSS is sampled at check
  boundaries, not peak memory. Timing includes emulator and debug-build overhead;
  it is not a physical-phone performance acceptance result.

Both models are loaded together. SDK `TRANSCRIBE_ONLY` prevents automatic echo
speech; the app explicitly calls synthesis. Endpointing is automatic at a
configured 0.8-second silence threshold. This does not yet prove explicit-stop
flush, cancellation, noisy speech, accents, microphone/playback, Bluetooth,
audio focus, production integration or sustained battery/thermal behavior.

See [the Android plan](../../docs/android-on-device-speech.md) for measured results
and the remaining Lucidity integration/physical-device acceptance work.

The first [online run](results/2026-09-26-emulator-online.json) and
[offline run](results/2026-09-26-emulator-offline.json) both passed the checks on
26 September 2026. Each recognition result omitted the initial “The”; a keyword
check passing is not a claim of a perfect transcript. All 29 cached file hashes
matched between runs. Raw WAVs, logs, screenshots and the offline connectivity
dump remain in `.context/android-speech-online/` and `.context/android-speech-offline/`
in the original workspace.

## Upstream provenance

Inspected [soniqo/speech-android](https://github.com/soniqo/speech-android) at
commit `f94c722575e34568f24762d3976a78dd3d52b22e` (release 0.0.22).

- `app/src/main/assets/transcriber_en.wav` is copied unchanged from upstream
  `sdk/src/androidTest/assets/meeting/transcriber_en.wav`. Its documented text is
  “The meeting starts at nine tomorrow morning, and the budget review comes
  first.” Upstream `MeetingFixtures.kt` describes synthetic speech generated
  with macOS `say`; no user's recording is included.
- `gradlew`, `gradle/wrapper/gradle-wrapper.jar`, and its properties are copied
  from that checkout. The wrapper script retains its copyright/license header.
- Upstream's Apache 2.0 license is included as `LICENSE-APACHE-2.0.txt` for these
  copied files. SDK model weights are downloaded at runtime, not bundled here;
  they retain their own upstream licenses.

No remote-device session or paid service is started by this probe.

## Direct EOU adapter

`python3 spikes/android-speech/run.py --serial emulator-5554 --direct` tests the
same JNI adapter used by the app. It explicitly installs only the five pinned,
SHA-verified Parakeet files. Two exact-transcript checks cover explicit stop and
cancel/restart. Initial silence and continuation across a model EOU are also
asserted. These broader checks currently fail; this adapter is not accepted for
normal dictation. See `results/2026-09-27-emulator-direct-failed.json` and the plan
for the observed continuation failure. Do not remove these assertions to get a pass.

The saved `results/2026-09-26-emulator-direct.json` passed the first two checks.
It retains a legacy `ttsModel` metadata field despite `directOnly: true`; no TTS
model was loaded in that run. Native output metadata/UI have since been corrected.

## Real React Native provider and Android settings

Build/install Lucidity's Android development APK, then run from the repo root:

```sh
python3 spikes/android-speech/run-react-native.py
adb -s emulator-5554 reverse tcp:8097 tcp:8097
adb -s emulator-5554 shell am start -n com.lucidity.app.dev/.MainActivity
```

This APK uses the bare React Native activity, not an Expo development-client URL
launcher. Set its development bundle host to `127.0.0.1:8097` using **Change Bundle
Location** in the React Native dev menu (`adb -s emulator-5554 shell input keyevent 82`),
then reload. ADB reverse keeps the local Metro connection available during offline
model checks. The runner temporarily selects `apps/mobile/scripts/android-speech-probe.tsx`
as the Expo entry and restores `package.json` on exit. Stop it with Ctrl-C.

The screen uses production settings and the Kokoro provider; downloads require
button presses. “Run installed-model checks” performs no downloads. “Run Kokoro checks” tests
only Kokoro, so a passing report from that button is not a Parakeet pass. It exercises
Parakeet microphone stop/abort and repeated Kokoro synthesis/playback, saving
`android-speech-report.json` and two WAVs in the app document directory. Repeat
with emulator networking disabled after the bundle and model files are present.
Microphone checks use emulator input, not a real speaker/microphone conversation.

On 27 September the full APK built and the Kokoro-only app check passed online
and after a process restart with emulator Wi-Fi/mobile data disabled. The two
reports are `results/2026-09-27-app-kokoro-{online,offline}.json`. Each run generated
two non-silent 24 kHz clips and exercised interrupted playback and replay. This
uses the production provider inside the diagnostic entry, not authenticated chat.
The initial run hit an emulator `SIGILL` in the ExecuTorch/XNNPACK SME2 path. Cold
booting this AVD with `kernel.parameters=arm64.nosme` in its `config.ini` resolved
it without modifying the APK. See the plan for the crash evidence and references.
The AVD config backup is `.context/android-avd-config-before-sme.ini`.

The final APK also passed the combined lifecycle check (Parakeet load, silent
emulator microphone abort/stop with correct callback counts, and Kokoro playback),
saved in `results/2026-09-27-app-lifecycle.json`. This does not assert recognition
accuracy. The Parakeet pause regression remains unresolved. Neither ticket is complete,
and physical-phone acceptance is still required.
