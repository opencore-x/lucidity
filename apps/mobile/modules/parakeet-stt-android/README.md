# Android on-device speech

Expo module for Parakeet EOU 120M dictation and explicit, verified model installation.

- `core/EouEngine.kt` + JNI link the existing `speech-android` 0.0.22 recognizer.
  They do not implement a decoder. See [native provenance](android/src/main/cpp/third_party/README.md).
- `core/EouRecorder.kt` owns the 16 kHz microphone, inference, pause policy, stop,
  abort and disposal. Events carry a session ID and complete text snapshots.
- `core/VerifiedModels.kt` provides SHA-256 verification, staging and atomic
  installation, cancellation, progress, storage checks and removal. Recognition
  and provider mounting never initiate a download.
- `core/EouModels.kt` pins five Parakeet assets (153,106,815 bytes).
- `core/KokoroModels.kt` pins the existing ExecuTorch export plus six English
  voices (353,517,632 bytes). Synthesis remains in React Native ExecuTorch; this
  module only installs its assets and returns local file URLs.

Parakeet supports Android 8/API 26+ and the SDK's 64-bit ABIs. Lucidity's current
release configuration is ARM64. Older Android installs retain system speech.
The app's default system selection remains available; selecting Parakeet never
implicitly falls back to a recognizer that could send audio to a server.

The C++ adapter adds 640 ms of silent context at start and explicit stop. This
preserved both boundary words in the fixed regression recording. This is not
an accuracy benchmark across speakers, pauses or environments.

**Experimental:** the current adapter fails the initial-silence and same-recording
continuation acceptance checks. It can omit words after pauses. The app labels
this opt-in accordingly; system recognition remains the default. Follow-up is
tracked in Lucidity task #444, with saved failing reports in the spike directory.

## Validation

Run the SDK/native fixture probe in `spikes/android-speech/`; `--direct` selects
this same STT adapter and its verified installer without loading a TTS model.
The manually launched React Native diagnostic entry is
`apps/mobile/scripts/android-speech-probe.tsx`. It uses the real app APK and
production providers/settings. See the spike README for serving it locally.

Physical-device acceptance remains required for live speech, Bluetooth/audio
routing, interruptions, long sessions, battery, thermals and practical latency.
