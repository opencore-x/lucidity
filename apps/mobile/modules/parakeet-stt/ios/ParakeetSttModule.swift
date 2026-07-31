import ExpoModulesCore

struct PrepareOptions: Record {
    @Field var tier: String = "1120ms"
}

struct StartOptions: Record {
    /// Silence that auto-commits the turn. 0 disables endpointing (plain tap-to-stop).
    @Field var silenceMs: Int = 1500
}

/// Expo bridge over {@link ParakeetRecognizer}.
///
/// Kept deliberately thin: everything interesting lives in the recognizer, and this file only
/// marshals arguments, hops callbacks onto the JS event bus, and keeps a single long-lived
/// recognizer so the (expensive) CoreML context survives between turns.
public class ParakeetSttModule: Module {
    private let recognizer = ParakeetRecognizer()

    public func definition() -> ModuleDefinition {
        Name("ParakeetStt")

        Events("onPartial", "onFinal", "onError", "onDownloadProgress")

        Property("isReady") { [weak self] in
            self?.recognizer.isReady ?? false
        }

        Property("isRecording") { [weak self] in
            self?.recognizer.isRecording ?? false
        }

        /// True when the int8 encoder wouldn't compile on the Neural Engine and we fell back to
        /// CPU. Transcription works, but slower — worth knowing before blaming the model.
        Property("loadedOnCpuOnly") { [weak self] in
            self?.recognizer.loadedOnCpuOnly ?? false
        }

        AsyncFunction("prepare") { (options: PrepareOptions?) in
            let tier = ParakeetRecognizer.Tier(rawValue: options?.tier ?? "1120ms") ?? .ms1120
            do {
                try await self.recognizer.prepare(tier: tier) { [weak self] progress in
                    self?.sendEvent("onDownloadProgress", ["progress": progress])
                }
            } catch let error as ParakeetRecognizer.RecognizerError {
                // Expo flattens a thrown Swift error to a message string, which would lose the
                // one bit the UI needs: whether re-downloading can help. Carry it in the code so
                // JS can decide between offering a repair and admitting defeat.
                let code = error.isRecoverableByRedownload ? "ERR_MODEL_INCOMPLETE" : "ERR_MODEL_UNUSABLE"
                throw Exception(
                    name: code,
                    description: error.errorDescription ?? "The speech model could not be loaded.",
                    code: code
                )
            }
        }

        /// Delete the downloaded bundles. Exposed because FluidAudio will not refetch a file it
        /// can see, so a truncated download is otherwise unrecoverable without reinstalling.
        AsyncFunction("clearModelCache") {
            await self.recognizer.dispose()
            self.recognizer.clearModelCache()
        }

        AsyncFunction("start") { (options: StartOptions?) in
            try await self.recognizer.start(
                silenceMs: options?.silenceMs ?? 1500,
                onPartial: { [weak self] text in
                    self?.sendEvent("onPartial", ["text": text])
                },
                onFinal: { [weak self] text, endpointed in
                    self?.sendEvent("onFinal", ["text": text, "endpointed": endpointed])
                },
                onError: { [weak self] message in
                    self?.sendEvent("onError", ["message": message])
                }
            )
        }

        AsyncFunction("stop") {
            await self.recognizer.stop()
        }

        AsyncFunction("abort") {
            await self.recognizer.abort()
        }

        AsyncFunction("dispose") {
            await self.recognizer.dispose()
        }

        OnDestroy {
            // The module can be torn down while the mic is still open (a reload during a turn).
            // Leaving the AVAudioSession active would keep the recording indicator lit and block
            // the next session from configuring cleanly.
            Task { await self.recognizer.dispose() }
        }
    }
}
