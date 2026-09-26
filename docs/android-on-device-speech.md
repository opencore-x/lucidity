# Android Kokoro and Parakeet plan

Researched 26 September 2026 against workspace commit `0b811f81`. Ankit has since
authorized implementation with the local emulator and borrowing a phone later.
The isolated SDK experiment lives in [`spikes/android-speech`](../spikes/android-speech/README.md).
Physical-device performance and live audio acceptance remain pending.

Both models can run locally on Android. Start with the existing ExecuTorch path
for Kokoro and evaluate the existing `speech-android` SDK for Parakeet EOU 120M
streaming recognition. It uses ONNX Runtime underneath. Neither requires an
NVIDIA GPU. Keep runtime selection and production readiness conditional on a
small physical-device experiment; a minimal integration can be developed and
tested in an emulator before physical hardware is available.

The user's direction is to treat Android as equally important and reuse an
existing speech toolkit. [speech-android](https://github.com/soniqo/speech-android)
is the closest functional counterpart to FluidAudio found in this research:
it provides a Kotlin SDK, model management, a speech pipeline, Parakeet EOU and
Kokoro support, and Android demo apps. Its documentation gives a Gradle dependency
and ready-made pipeline API. [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)
is another existing toolkit with Android, Java and Kotlin support. The intended
Lucidity work is an adapter around a selected library plus app lifecycle and
download controls. A custom recognizer/decoder is a last resort requiring a
documented gap in the available libraries.

The Lucidity task service already has **#462, Kokoro TTS on Android**, and
**#444, Parakeet STT on Android**. Both are now in progress. The SDK findings and the
hardware/testing constraint below were added as comments at Ankit's request on
26 September. Use those tasks instead of creating duplicates. **#443, Android
platform speech**, is also pending, although parts of its description are stale:
the checkout already contains `PlatformStt`, Android engine routing, and Android
voice settings. Verify the current complete voice flow during the experiment;
task text alone does not prove that implementation or acceptance is missing.

**Integration checkpoint — 26 September 2026**

Ankit explicitly approved moving forward before obtaining a phone. Physical
hardware is a release acceptance step, not a prerequisite for this implementation.
Both tasks have been updated with that decision.

The workspace now contains:

- An Android-only Expo module under `apps/mobile/modules/parakeet-stt-android`.
  A thin JNI adapter calls the recognizer in the pinned Speech Android SDK;
  it adds no custom decoder and loads EOU without the SDK's TTS pipeline.
- A separate Android STT selection, full partial snapshots, session IDs,
  microphone start/stop/abort, background cancellation, and model disposal.
  Choosing Parakeet never silently switches to a possibly networked recognizer.
- Explicit downloads with immutable revisions, per-file SHA-256 checks, staging,
  cancellation, progress, retry by tapping Download again, and removal.
  Parakeet is 153,106,815 bytes. ExecuTorch Kokoro with six English voices is
  353,517,632 bytes. See the native module README for manifests/provenance.
- Android voice settings, an independent Kokoro opt-in, voice/speed selection
  and preview. Kokoro receives only verified local file URLs on Android.
  System speech remains the default and the visible fallback while Kokoro loads.
  Existing iOS model routing is retained.

**Verified checkpoint — 27 September 2026 (still in progress)**

The full Expo debug APK now builds and installs. Disk cleanup resolved the native
packaging failure. The production Android voice settings render inside the
manually launched diagnostic entry in that APK. Five focused STT adapter tests,
three synthesis queue tests and the mobile TypeScript check passed.

**Kokoro now passes the app integration smoke check.** The explicit installer
completed the 353,517,632-byte download and verification. The existing ExecuTorch
provider loaded those local files, synthesized two non-silent 24 kHz clips, stopped
the first playback, and completed a second playback. This passed again after a
process restart with Wi-Fi/mobile data disabled; the connectivity dump reports
`Active default network: none`. The debug JS bundle still comes from local Metro
through ADB reverse. The test uses the app's real provider/settings, not the normal
authenticated chat flow. Each generated clip has 51,484 samples (2.145 seconds).
Observed warm synthesis was 0.83–1.33 seconds on this emulator, not phone performance.
Audio quality has not been evaluated by listening.

After rebuilding/installing the final workspace APK, the combined app harness
also passed Parakeet load, microphone abort (no terminal callbacks), microphone
stop (exactly one final), and Kokoro stop/replay. These microphone checks used
silent emulator input and do **not** test speech accuracy. The report is
`spikes/android-speech/results/2026-09-27-app-lifecycle.json`. The combined checks
also passed after another process restart with both radios disabled, saved as
`2026-09-27-app-lifecycle-offline.json`; the connectivity dump again confirms no
active default network.

The first ExecuTorch attempt crashed with `SIGILL` in
`kai_get_sme_vector_length_u8` / the XNNPACK SME2 kernel path. The ARM64 AVD reported
SME2 CPU features but could not execute that path. Adding `kernel.parameters=arm64.nosme`
to this AVD's `config.ini` and cold booting removed the reported SME features and
resolved the crash with the same APK. This is an emulator setup workaround, not an
app patch or evidence about physical-phone behavior. The option is documented by
[Linux](https://docs.kernel.org/6.5/admin-guide/kernel-parameters.html), and Android
supports appending AVD `kernel.parameters` in its
[emulator startup code](https://android.googlesource.com/platform/external/qemu/+/emu-master-dev/android/android-emu/android/main-kernel-parameters.h).

**Parakeet has an unresolved dictation acceptance failure.** The direct adapter
still passes two exact short recordings, including cancel/restart and first/last
word retention. Broader assertions expose errors after initial silence and when
continuing after a pause in the same recording. The two-utterance check drops words
from the second sentence. Endpoint replay, beam search, and isolated SDK decoder
experiments did not resolve it; the unproven SDK modifications were discarded.
The checked-in adapter still calls the original pinned SDK. Do not call it ready
for normal dictation or infer a pass from the earlier short-recording report.

Saved reports:

- `spikes/android-speech/results/2026-09-27-app-kokoro-online.json`
- `spikes/android-speech/results/2026-09-27-app-kokoro-offline.json`
- `spikes/android-speech/results/2026-09-27-emulator-direct-failed.json`

The Kokoro reports are **Kokoro-only** runs of the app diagnostic entry. Raw WAVs,
screenshots and connectivity evidence are under `.context/android-app-kokoro-{online,offline}`;
the initial native crash is in `.context/android-kokoro-native-crash.log`. The full
build log is `.context/android-app-build-14.log`; the local build init script
`.context/android-low-disk.gradle` disables native debug symbols to reduce space.
The older passing direct report remains historical evidence of the two short checks.

Ankit approved preparing this milestone for a PR on 27 September and deferred
further accuracy improvements. Parakeet is explicitly labelled experimental in
Settings, with a warning that it may miss words after pauses. System speech
remains the default; Lucidity tasks #444 and #462 retain the follow-up work.

Neither ticket is complete. Remaining acceptance includes the Parakeet failure,
normal chat/reply flows, download interruption/corruption/removal, microphone
background/interruption behavior, and physical-phone latency, listening quality,
Bluetooth, battery and thermals. The Android twin checker also reports existing
unmapped `icloud`/`guitar` symbols and 26 missing Android twins outside this change.

**Emulator checkpoint — 26 September 2026**

Built and installed the standalone ARM64 probe with SDK
`audio.soniqo:speech:0.0.22`. The native inference smoke checks passed with
networking enabled, then again with Wi-Fi/mobile data disabled. Android's
connectivity dump reported `Active default network: none` during the second run;
both radio settings were restored afterward. This is an SDK experiment, not
the complete Lucidity app or its existing ExecuTorch Kokoro integration.

| Check | Observed result |
| --- | --- |
| Model installation and load | Both exact selected models loaded; 29 cached files totaling 330,179,476 bytes (about 315 MiB); hashes unchanged in the offline run |
| Kokoro short-turn, `af_heart` | Four non-silent 24 kHz WAVs across both runs; 2.65 seconds of audio each |
| Parakeet EOU 120M INT8 | Four sessions emitted seven nonempty partials and exactly one final each; all eight expected keywords matched |
| Session reuse | Two recognition sessions per loaded pipeline completed without stale/duplicate finals within the test's observation window |
| Offline operation | The same synthesis and recognition checks passed from cached models without an active default network |
| Sampled memory | Roughly 634–723 MiB process PSS with both models loaded; these are boundary samples, not peak or whole-Lucidity memory |

The final transcript was consistently “meeting starts at nine tomorrow morning
and the budget review comes first”. It omitted the fixture's opening **“The”**.
Investigate model/VAD startup and first-word retention before treating this as
dictation acceptance. Partials arrived as **text deltas**, sometimes splitting
words (`" starts at n"`, `"ine tomorrow mor"`); the Lucidity adapter must accumulate
them into complete partial snapshots.

Emulator/debug observations only: loading took 3.1–8.5 seconds; the fixed Kokoro
prompt took 5.1–11.6 seconds to synthesize. The short-turn graph's capacity check
split and retried that prompt, as recorded in native logs. Parakeet's first
partial arrived after 1.2–1.4 seconds, and its final after about 5.4–5.5 seconds
from starting the 4.122-second recording. The SDK's much smaller `reportedSttMs`
field must not be used as end-to-end recognition latency. None of these
times establishes performance on a phone.

The [probe README](../spikes/android-speech/README.md) contains the commands,
fixture provenance and exact assertions. The saved
[online report](../spikes/android-speech/results/2026-09-26-emulator-online.json)
and [offline report](../spikes/android-speech/results/2026-09-26-emulator-offline.json)
contain individual results and model hashes. Audio, screenshots and logs are
saved under `.context/android-speech-online/` and `.context/android-speech-offline/`.

Still to validate: Lucidity's ExecuTorch route, Expo/native integration, first-word
accuracy on a corpus, stop/abort semantics, download interruption/removal,
live microphone and playback, physical-phone responsiveness, Bluetooth, audio
focus and sustained resource use. These tasks remain in progress.

**What exists in Lucidity**

| Area | Current implementation | Android work |
| --- | --- | --- |
| Kokoro speech output | ExecuTorch 0.9.2, Expo resource fetcher 0.9.1, audio-api 0.13.1; lazy loading, warm-up, serialized synthesis and sentence prefetch | Verify the existing pipeline on Android, then add capability-based selection and model controls |
| Parakeet recognition | EOU 120M through FluidAudio/CoreML in an iOS-only Expo module | An Android Expo adapter around an existing speech SDK and compatible model artifacts |
| Android defaults | Platform recognition through `expo-speech-recognition`, output through `expo-speech` | Retain these as selectable defaults |
| Model installation | iOS-oriented catalog; Parakeet delegates installation to FluidAudio | Android artifact manifest, verified multi-file installation and lifecycle |

The iOS Parakeet selection is persisted as `parakeet-unified`, but currently
loads EOU 120M. Preserve that existing key. It does not mean the app currently
runs Unified 0.6B. The code records an earlier mistake where a different, larger
model was integrated after the EOU experiment; the Android work must validate
the exact artifact it will ship.

Kokoro is explicitly blocked on Android in `KokoroProvider.tsx` and
`tts/index.ts`. The recorded failure was an endless “Preparing…” state after
enabling it. Current code registers the Expo resource fetcher and warms the
model, but this session did not establish the old failure's root cause. Removing
platform checks alone is insufficient. Also, `KokoroTts` currently stays silent
when unavailable; an old provider comment suggesting automatic device fallback
does not describe its actual behavior.

**Evidence and runtime choice**

1. **Kokoro: reuse React Native ExecuTorch first.** Its versioned 0.9.x docs
   demonstrate the same Kokoro hook and audio-api playback used in Lucidity.
   Published OnePlus 12 measurements are approximately 1.55–1.63 seconds for
   native synthesis of a roughly 60-token input yielding 2–5 seconds of audio.
   These exclude preprocessing and React Native overhead and are not Lucidity
   end-to-end timings. They establish an Android path, while leaving midrange
   responsiveness to measure. See the [0.9.x TTS API](https://docs.swmansion.com/react-native-executorch/docs/0.9.x/hooks/natural-language-processing/useTextToSpeech)
   and [upstream benchmarks](https://docs.swmansion.com/react-native-executorch/docs/0.9.x/benchmarks/inference-time).
2. **Parakeet: evaluate the speech-android SDK's EOU 120M path first.**
   [speech-android](https://github.com/soniqo/speech-android) provides Kotlin/JNI
   packaging around a C++ speech engine with EOU support. Its maintainer reports
   CPU-only Android operation in an [ONNX Runtime demonstration](https://github.com/microsoft/onnxruntime/discussions/29780).
   This is a community implementation and self-reported benchmark, not an
   NVIDIA Android SDK or a Lucidity validation. Its
   [converted bundle](https://huggingface.co/soniqo/Parakeet-EOU-120M-ONNX-INT8)
   is approximately 153 MB. Audit a pinned revision, export provenance,
   dependencies and STT-only integration before adopting it. In particular, its
   language claims conflict with NVIDIA's English-only base-model card; do not
   advertise multilingual EOU support from that claim.
   Inspection of SDK **0.0.22** also found an integration constraint:
   `SpeechPipeline` constructs TTS even in `TRANSCRIBE_ONLY` mode, and its
   downloader includes an unused DeepFilter enhancement model. The standalone
   `StreamingTranscriber` API currently selects Nemotron 0.6B, not Parakeet EOU.
   The combined emulator probe intentionally exercises that existing pipeline.
   Before adopting it for Lucidity's STT-only selection, resolve the extra TTS
   download/load through an upstream API change or a small SDK adapter using its
   existing EOU decoder. Do not silently substitute Nemotron to use the more
   convenient API, or keep a duplicate Kokoro model alongside ExecuTorch.
3. **Parakeet alternative: sherpa-onnx with an explicitly chosen model.**
   The project documents Parakeet TDT v2/v3 and Unified ONNX exports, and links
   actual Android APKs. Its v3 INT8 example has approximately 640 MB of unpacked
   model files. These particular examples use offline recognition with
   simulated streaming/VAD; they do not establish EOU 120M support or equivalent
   incremental latency. Use them if the EOU route cannot be made dependable and
   the measured dictation experience is acceptable. See
   [Parakeet models and Android demos](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer-models.html).
4. **Kokoro alternative: sherpa-onnx.** It also supplies
   [Kokoro models](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/kokoro.html)
   and [Android TTS APKs](https://k2-fsa.github.io/sherpa/onnx/tts/apk.html).
   Compare it only if ExecuTorch fails the experiment. Avoid adding another
   production TTS runtime solely to make STT and TTS use the same library.

[NVIDIA's EOU model card](https://huggingface.co/nvidia/parakeet_realtime_eou_120m-v1)
describes 120M parameters, streaming recognition with an end-of-utterance token,
16 kHz mono input, English-only output without punctuation/capitalization, and
the NVIDIA Open Model License. Plan the first Android release around that
English behavior. The selected SDK should own mobile preprocessing, stream state
and decoding. ONNX Runtime itself
[supports Android deployment](https://onnxruntime.ai/docs/tutorials/mobile/).

**Delivery sequence**

**Hardware access, confirmed by Ankit:** he does not yet own an Android device
and plans to borrow or buy a used phone in the next few days. The local
`Medium_Phone_API_36.1` ARM64 AVD now boots and runs the diagnostic APK. No
physical Android phone is connected. The experiment uses 4 GB of emulator RAM,
four virtual CPU cores and software graphics. Development and functional
testing can proceed in this environment.
Use prerecorded speech fed through the actual native streaming path, fixed TTS
prompts and saved output audio for repeatable correctness tests.

For physical hardware measurements without owning a phone,
[Firebase Test Lab](https://firebase.google.com/docs/test-lab) supports physical
devices and instrumentation tests, while
[Android Device Streaming](https://developer.android.com/studio/run/android-device-streaming)
provides interactive remote physical devices. A fixture-based benchmark harness
could use these to measure model timing and memory on Android chips. Check
account access, quotas and device availability when scheduling; no cloud run has
been arranged. Those tests still leave live microphone/speaker acoustics,
Bluetooth and realistic battery/thermal behavior for a tester or borrowed phone.
Track hardware acceptance separately from emulator-tested functionality.

Google's [published quotas and pricing](https://firebase.google.com/docs/test-lab/usage-quotas-pricing),
checked 26 September 2026:

| Service | Access | Free allowance | Paid usage |
| --- | --- | --- | --- |
| Android Device Streaming | Interactive access to a remotely hosted real phone from Android Studio | 30 minutes per Firebase project per month | Blaze plan: $0.15 per additional minute ($9/hour) |
| Firebase Test Lab | Automated tests on hosted physical phones | Spark: 5 physical-device test runs/day; Blaze: 30 physical-device test minutes/day | Blaze: $5 per physical device-hour after the free allowance, billed per minute |

These are services to configure, not devices already connected to this
workspace. No cloud session or paid usage has been started. The local runner is
currently an ADB-driven diagnostic Activity, not an instrumentation-test APK;
automated Test Lab execution would need that additional test entry point.

1. **Minimal integration, pinned artifacts and hardware experiment.** Begin
   with the emulator and fixture-based checks above. Then use a release-like
   arm64 build on a physical midrange phone and a recent flagship, remotely or
   locally, ideally covering different chip vendors. Record OS, SoC, RAM, runtime versions, model hashes,
   thread counts and thermal state. An emulator can validate installation and
   callbacks, but is not the speed acceptance environment. Exercise the existing
   Android platform voice flow as the baseline. Start Kokoro with the current
   dependency versions and American-English voices; test EOU through the existing
   SDK in a minimal STT-only harness. Inspect its default downloader so it does not
   fetch unrelated TTS, LLM or enhancement models. Validate model provenance and
   license notices, including runtime and phonemizer dependencies. If the EOU
   SDK/export is unsuitable, compare other existing EOU implementations and
   sherpa's supported models; record the concrete limitation before proposing
   ownership of a custom decoder.
2. **Ship Kokoro under #462.** Keep the shared `TtsEngine`, sentence queue,
   serialized `forward()` calls, warm-up and playback pipeline. Enable mounting
   on supported Android builds only after the experiment passes. Update
   `resolveTtsEngine()` to honor Android's selected voice and readiness rather
   than selecting solely by platform. Add System default/Natural voice choice,
   explicit download, byte progress, preparation state, actionable failure,
   retry, remove, voice choice and preview to the Android settings component.
   Separate download intent from an old restored `kokoroEnabled` flag so the
   first upgraded launch cannot start a large download without a choice.
   Define Android device-voice fallback visibly at an utterance boundary;
   preserve the existing iOS silence policy. Check all callers that currently
   treat `kokoroEnabled` as a general spoken-replies switch.
3. **Integrate Parakeet under #444.** Wrap the selected SDK in a tracked
   Android-only Expo module, for example `modules/parakeet-stt-android`, and a JS
   adapter implementing `SttEngine`. Reuse the shared interface while preserving
   the Swift module.
   Keep microphone PCM, resampling, feature extraction, inference and decoder
   state on the native side; send transcript/status events to JavaScript.
   Connect the SDK's lifecycle to permission handling, readiness, prewarm, partials, stop/final,
   abort, endpointing and disposal. A clean stop must flush trailing audio and
   emit one final; abort must prevent late commits; endpointing must close the
   microphone. Match Lucidity's configurable pause behavior rather than
   adopting the SDK demo's automatic turn ending. Reset model caches per
   session. Do not claim contextual-vocabulary bias unless that exact decoder
   supports it. Report `supportsPartials` according to the actual chosen engine.
4. **Installation and engine selection.** Extend the catalog with platform,
   architecture, artifact revision, runtime compatibility, language, real sizes
   and file hashes. Keep Android ONNX bundles separate from iOS CoreML caches
   and installed markers. Download only after an explicit selection, verify
   every required artifact and atomically mark a completed installation. Handle
   interrupted downloads, low storage, cancellation, retry, deletion and cache
   eviction. Never equate a stale marker with a loadable model. Keep model
   weights outside the APK/AAB. Use an explicit Android model key for a new
   variant; preserve iOS's saved key and require Android installation before
   activating a restored preference. Update `catalog.ts`, `useVoiceModels`,
   the STT resolver and Android settings together.
5. **Combined validation and internal release.** Test dictation followed by
   spoken replies, interrupting playback to dictate, rapid start/stop, audio
   focus changes, wired/Bluetooth routing, background/foreground and memory
   pressure. Measure both engines loaded together and release heavy contexts
   when appropriate. Test the installed models with networking disabled. A local
   Parakeet failure must offer an explicit system-recognizer choice: the current
   `useVoiceInput` fallback can enter `PlatformStt`, which can retry over the
   network, so an on-device selection needs a deliberate fallback policy.
   Make missing-module/build errors platform-correct. Build a new Android
   binary for the native STT module, validate it on the Play internal track,
   then expand availability to the device classes supported by the evidence.

**Proposed acceptance criteria**

These are proposed engineering targets, not existing benchmark results or
previously approved product requirements.

| Check | Proposed acceptance |
| --- | --- |
| Kokoro responsiveness | Warm first audible sample within 2 seconds for a fixed short sentence; sustained generation faster than playback on the supported midrange class |
| Streaming Parakeet | First partial and explicit-stop final each within 1 second at p95 on a fixed corpus; sustained real-time processing; automatic pause duration measured separately |
| Speech correctness | Compare the same recordings with iOS EOU and Android system recognition, including Indian English, names and project vocabulary; quantify word errors and endpoint cutoffs before choosing a quality claim |
| Reliability | No missing first/last words, duplicate commits, post-abort transcripts, endless preparation states or microphone left running |
| Resource use | Record cold/warm load time, download and installed sizes, peak whole-app PSS/RSS, battery and thermal behavior across a 10-minute session; no OOM or growing inference backlog |
| Offline and installation | Airplane-mode recognition/playback after installation; clean recovery from interrupted/corrupt downloads and missing files |

If a model misses these targets, retain the working system option and record the
specific device/runtime/model result. A slow export does not establish that the
model is impossible on all Android hardware; try the identified alternative or
limit availability to the measured supported device class.

Keep native source under tracked `modules/` and Gradle changes in a module or
Expo config plugin. `apps/mobile/android/` is generated and ignored. Preserve the
existing arm64 release scope and verify any new native libraries and final AAB
for [16 KB page-size compatibility](https://developer.android.com/guide/practices/page-sizes).
Implementation checks should include the mobile typecheck, Android twin check,
focused lifecycle/download tests and an actual release build. Run iOS regression
checks where shared engine selection, downloads or playback change.

The first deliverable is a reproducible minimal integration report identifying
what passed in the emulator and what remains for physical-device acceptance.
Device experiment reports then establish the runtime decision and supported
device scope. Kokoro can ship independently once validated while Parakeet's
native integration is completed. The user authorized emulator work after the
initial planning update, and both task statuses were changed to in progress.
Production speech behavior has not changed.
