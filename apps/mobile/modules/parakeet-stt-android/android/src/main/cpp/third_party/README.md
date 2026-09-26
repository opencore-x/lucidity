# Native ABI provenance

The JNI adapter links **audio.soniqo:speech:0.0.22** from Maven Central. Gradle extracts its
prebuilt native libraries only; it does not add the SDK Kotlin facade or its transitive
Kotlin/AndroidX dependencies to the Expo application.

- Speech Android release source: https://github.com/soniqo/speech-android/tree/f94c722575e34568f24762d3976a78dd3d52b22e
- Its speech-core submodule: https://github.com/soniqo/speech-core/tree/f0050757a7d7d24c60b17e60016989ecd07a491d
- `speech-core/include`: five unchanged headers needed to call the exported recognizer.
- `onnxruntime`: unchanged C API headers from https://github.com/microsoft/onnxruntime/tree/v1.27.0/include/onnxruntime/core/session
- Upstream licenses are included alongside both sets of headers.

The core class is named `OnnxNemotronStreamingStt`, but these paths select Parakeet EOU
120M, the same recognizer used by the SDK's `PARAKEET_EOU` branch. The public Kotlin
`StreamingTranscriber` selects a different, larger model and is deliberately not used.

This is a **version-specific C++ ABI**, not a promise of upstream ABI stability. Update the
AAR and matching headers together and rerun the native probe and real Expo APK checks.
The app uses its NDK's shared C++ runtime; the emulator checks must catch missing symbols
or incompatible native libraries after dependency upgrades. Parakeet loading is gated to
Android 8/API 26 and later; the rest of the app keeps its existing Android minimum.

`EouModels.kt` and `KokoroModels.kt` pin immutable Hugging Face revisions, byte sizes and
SHA-256 digests. They install into application-private persistent storage only after an
explicit user action. No microphone or inference method downloads models.
