import AVFoundation
import CoreML
import FluidAudio
import Foundation

/// Live microphone → Parakeet Unified 0.6B streaming transcription, with silence endpointing.
///
/// Two design notes that are easy to get wrong later:
///
/// **Inference never runs on the audio thread.** The tap callback is real-time; blocking it
/// glitches capture and, on a loaded device, drops buffers that then look like recognition
/// errors. So the tap does nothing but measure loudness and hand a copy downstream, and a
/// separate task feeds the model.
///
/// **Endpointing is RMS-based, not model-based.** The Unified model has no end-of-utterance
/// head — that exists only on Parakeet EOU 120M, whose decoder emits the signal directly. Rather
/// than carry a second ASR model (or a VAD model) purely to end turns, we time continuous
/// silence after speech has started. This is only viable because Parakeet, unlike Whisper, does
/// not hallucinate words into silence — that hallucination is precisely what made the old
/// Whisper auto-stop unusable and forced tap-to-stop. If this proves fragile in noisy rooms,
/// Silero VAD via FluidAudio's `VadManager` is the upgrade, not a rewrite.
final class ParakeetRecognizer {
    enum RecognizerError: LocalizedError {
        case notPrepared
        case noInputFormat
        /// The bytes arrived but CoreML would not build an execution plan from them. Carries the
        /// on-disk vs expected size of the encoder weights, because the two causes need opposite
        /// responses and only that number tells them apart: a short file is a truncated download
        /// (deleting and refetching fixes it), a full-size one that still won't compile is the
        /// model being wrong for this device (refetching will fail identically, forever).
        case modelUnreadable(onDisk: Int64?, expected: Int64, underlying: String)

        var errorDescription: String? {
            switch self {
            case .notPrepared: return "The speech model has not finished loading."
            case .noInputFormat: return "The microphone reported no usable input format."
            case let .modelUnreadable(onDisk, expected, underlying):
                let detail: String
                if let onDisk, onDisk < expected {
                    let got = ByteCountFormatter.string(fromByteCount: onDisk, countStyle: .file)
                    let want = ByteCountFormatter.string(fromByteCount: expected, countStyle: .file)
                    detail = "The download stopped early — \(got) of \(want) arrived."
                } else if onDisk == nil {
                    detail = "Part of the model is missing from storage."
                } else {
                    detail = "The model downloaded completely but this device can't load it."
                }
                return "\(detail) (\(underlying))"
            }
        }

        /// Whether deleting the files and downloading again stands a chance. False for a
        /// full-size bundle that still won't compile — offering "try again" there is a lie.
        var isRecoverableByRedownload: Bool {
            guard case let .modelUnreadable(onDisk, expected, _) = self else { return false }
            return onDisk == nil || onDisk! < expected
        }
    }

    /// Which encoder export to fetch and load.
    ///
    /// **fp16, despite costing twice the download**, because int8 does not run on an A16: the
    /// iPhone 14 Pro fails to build an execution plan for it on the Neural Engine *and* on the
    /// CPU, so there is no configuration where the cheaper export works there. FluidAudio already
    /// documents the third failure (int8 on the GPU aborts MPSGraph's MLIR pass), which leaves
    /// fp16 as the only export that is safe across compute units. int8's own selling point is
    /// size, not speed — FluidAudio measures identical WER and identical ANE latency for the two —
    /// so this trades ~590 MB of disk for a model that loads at all, and gives up nothing else.
    private static let encoderPrecision: UnifiedEncoderPrecision = .fp16

    /// Where FluidAudio keeps this repo's CoreML bundles. Mirrors `ModelHub`'s own layout —
    /// deliberately NOT `ModelHub.clearAllCaches()`, which would also delete Kokoro's TTS voices.
    static var modelsDirectory: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("FluidAudio/Models")
    }

    /// Ask FluidAudio for the bundle name rather than composing it here. The two must agree or the
    /// size check below reads a path that doesn't exist, reports "missing", and offers a repair
    /// that cannot help — which is exactly what a hand-written `_int8` suffix did the moment the
    /// precision changed, since fp16 bundles carry no suffix at all.
    private func encoderWeightsSize(tier: Tier) -> Int64? {
        guard let dir = Self.modelsDirectory else { return nil }
        let bundle = ModelNames.ParakeetUnified.streamingEncoderFile(
            precision: Self.encoderPrecision, contextSuffix: tier.config.contextSuffix)
        let path = dir
            .appendingPathComponent(Repo.parakeetUnified.folderName)
            .appendingPathComponent(bundle)
            .appendingPathComponent("weights/weight.bin")
        let attrs = try? FileManager.default.attributesOfItem(atPath: path.path)
        return (attrs?[.size] as? NSNumber)?.int64Value
    }

    /// Delete streaming encoder bundles we are not going to load.
    ///
    /// FluidAudio's cache only ever grows: it fetches what's missing and never removes what's
    /// obsolete. So changing precision or latency tier strands the previous encoder on disk
    /// permanently — ~590 MB for an abandoned int8 bundle, ~1.18 GB for an fp16 one — counted by
    /// nothing the Settings screen shows and invisible until the phone runs out of space. Every
    /// device that tried the int8 build has one of these. Runs immediately before the load, so
    /// the bundle being written by an in-flight download is never a candidate.
    private func pruneStaleEncoders(keeping tier: Tier) {
        guard let dir = Self.modelsDirectory?
            .appendingPathComponent(Repo.parakeetUnified.folderName)
        else { return }
        let keep = ModelNames.ParakeetUnified.streamingEncoderFile(
            precision: Self.encoderPrecision, contextSuffix: tier.config.contextSuffix)
        let entries = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        for name in entries
        where name.hasPrefix("parakeet_unified_encoder_streaming_") && name != keep {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
        }
    }

    /// Render a failure with its domain and numeric code, not just `localizedDescription`.
    /// CoreML hands the same sentence ("Failed to build the model execution plan") to a dozen
    /// unrelated causes, so the code is the only part that identifies which one — and it's the
    /// first thing anyone diagnosing this from a user's phone will need.
    private func describe(_ error: Error) -> String {
        let ns = error as NSError
        return "\(ns.domain) \(ns.code): \(ns.localizedDescription)"
    }

    /// Delete this repo's bundles so the next `prepare()` refetches them. Necessary because
    /// FluidAudio's cache check is existence-only (`ModelCache.missingModels` calls `fileExists`
    /// and nothing else), so a half-written file is treated as present and never re-downloaded —
    /// leaving the model permanently unloadable with no way out from inside the app.
    func clearModelCache() {
        if let dir = Self.modelsDirectory {
            ModelHub.clearCache(for: .parakeetUnified, directory: dir)
        }
    }

    /// Latency/accuracy tiers of the Unified encoder, expressed as the encoder's context window.
    /// 1120 ms is the default because it measured the best streaming word error rate of the four
    /// (2.25%), not because it's the middle one — 320 ms is both less accurate AND far more
    /// expensive, since it re-encodes a ~6 s window every 160 ms.
    enum Tier: String {
        case ms320 = "320ms"
        case ms640 = "640ms"
        case ms1120 = "1120ms"
        case ms2080 = "2080ms"

        var config: UnifiedConfig {
            switch self {
            case .ms320: return UnifiedConfig(leftFrames: 70, chunkFrames: 2, rightFrames: 2)
            case .ms640: return UnifiedConfig(leftFrames: 70, chunkFrames: 7, rightFrames: 1)
            case .ms1120: return UnifiedConfig(leftFrames: 70, chunkFrames: 7, rightFrames: 7)
            case .ms2080: return UnifiedConfig(leftFrames: 70, chunkFrames: 13, rightFrames: 13)
            }
        }

        /// Size of this tier's encoder `weights/weight.bin` in the HuggingFace repo
        /// (`FluidInference/parakeet-unified-en-0.6b-coreml`). Each [L,C,R] tier is a separately
        /// converted bundle, so the sizes differ — by under 0.2%, which is why an earlier single
        /// constant went unnoticed, and also why only a genuinely truncated file trips the check.
        func expectedEncoderWeightsBytes(precision: UnifiedEncoderPrecision) -> Int64 {
            switch (self, precision) {
            case (.ms320, .int8): return 589_486_784
            case (.ms320, .fp16): return 1_175_592_256
            case (.ms640, .int8): return 589_683_392
            case (.ms640, .fp16): return 1_175_985_472
            case (.ms1120, .int8): return 589_979_840
            case (.ms1120, .fp16): return 1_176_575_296
            case (.ms2080, .int8): return 590_571_264
            case (.ms2080, .fp16): return 1_177_754_944
            }
        }
    }

    // The CONCRETE actor, deliberately not the `any StreamingAsrManager` existential that
    // `StreamingModelVariant.createManager()` hands back. Behind the protocol only the no-arg
    // `loadModels()` is visible, which means no progress handler — and this model is a ~590 MB
    // download, so a silent multi-minute wait on first use is not an option. The existential also
    // pins a raw `MLModelConfiguration` instead of the ANE-oriented default.
    private var manager: StreamingUnifiedAsrManager?
    private var loadedTier: Tier?

    /// True when the Neural Engine rejected the encoder and we fell back to CPU. Surfaced to JS so
    /// the latency is explainable rather than looking like a regression — on this path every
    /// partial arrives late, and without the flag that reads as the model being bad.
    private(set) var loadedOnCpuOnly = false

    private let engine = AVAudioEngine()
    private var continuation: AsyncStream<AVAudioPCMBuffer>.Continuation?
    private var consumeTask: Task<Void, Never>?

    private let lock = NSLock()
    private var heardSpeech = false
    private var lastLoudAt: Date?
    private var silenceLimit: TimeInterval = 0
    private var finished = false

    private var onPartial: ((String) -> Void)?
    private var onFinal: ((String, Bool) -> Void)?
    private var onError: ((String) -> Void)?

    /// Speech-vs-room-tone threshold. Generous on purpose: triggering late by a buffer costs
    /// nothing, while triggering on a fan would keep the turn open forever.
    private let speechRms: Float = 0.02

    var isReady: Bool { manager != nil }
    var isRecording: Bool {
        lock.lock(); defer { lock.unlock() }
        return continuation != nil
    }

    // MARK: - Model lifecycle

    func prepare(tier: Tier, onProgress: @escaping @Sendable (Double) -> Void) async throws {
        if manager != nil && loadedTier == tier { return }
        if manager != nil { await cleanupManager() }

        let progressHandler: ProgressHandler = { progress in
            onProgress(progress.fractionCompleted)
        }

        pruneStaleEncoders(keeping: tier)

        var mgr = StreamingUnifiedAsrManager(
            config: tier.config, encoderPrecision: Self.encoderPrecision)
        do {
            try await mgr.loadModels(to: nil, configuration: nil, progressHandler: progressHandler)
        } catch {
            // FluidAudio's default configuration is `.cpuAndNeuralEngine`, so a failure here means
            // the Neural Engine refused the encoder — it surfaces as CoreML -14, "Failed to build
            // the model execution plan", which reads like a corrupt download even when the bytes
            // are complete. Retrying on CPU is nearly free: the files are already on disk, so this
            // re-compiles rather than re-fetches. Slower, but a working mic beats a fast unusable
            // one. (For int8 this fallback is known to be futile on A16 — both paths fail — which
            // is why the precision above is fp16. Keep the retry: it costs one compile and covers
            // the devices where only the ANE is the problem.)
            let cpuOnly = MLModelConfiguration()
            cpuOnly.computeUnits = .cpuOnly
            mgr = StreamingUnifiedAsrManager(
                config: tier.config, encoderPrecision: Self.encoderPrecision)
            do {
                try await mgr.loadModels(
                    to: nil, configuration: cpuOnly, progressHandler: progressHandler)
                loadedOnCpuOnly = true
            } catch let fallbackError {
                // Both paths failed. Distinguish a short file (refetching helps) from a complete
                // one that still won't compile (it never will) — the UI offers different advice.
                throw RecognizerError.modelUnreadable(
                    onDisk: encoderWeightsSize(tier: tier),
                    expected: tier.expectedEncoderWeightsBytes(precision: Self.encoderPrecision),
                    underlying: describe(fallbackError)
                )
            }
        }
        manager = mgr
        loadedTier = tier

        // Build the CoreML graph now rather than inside the user's first sentence. Without this
        // the opening seconds of the first utterance are measurably worse — the spike saw
        // front-loaded errors ("lucid ebble" for "Lucidity repo") that disappeared once warm.
        await warmUp(mgr)
        onProgress(1.0)
    }

    private func warmUp(_ mgr: StreamingUnifiedAsrManager) async {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16_000),
              let channel = buffer.floatChannelData?[0]
        else { return }
        buffer.frameLength = 16_000
        for i in 0..<16_000 {
            channel[i] = 0.05 * sinf(2 * .pi * 220 * Float(i) / 16_000)
        }
        try? await mgr.appendAudio(buffer)
        try? await mgr.processBufferedAudio()
        _ = try? await mgr.finish()
        try? await mgr.reset()
    }

    private func cleanupManager() async {
        if let manager { await manager.cleanup() }
        manager = nil
        loadedTier = nil
    }

    func dispose() async {
        await abort()
        await cleanupManager()
    }

    // MARK: - Capture

    func start(
        silenceMs: Int,
        onPartial: @escaping (String) -> Void,
        onFinal: @escaping (String, Bool) -> Void,
        onError: @escaping (String) -> Void
    ) async throws {
        guard let manager else { throw RecognizerError.notPrepared }
        if isRecording { return }

        self.onPartial = onPartial
        self.onFinal = onFinal
        self.onError = onError

        lock.lock()
        heardSpeech = false
        lastLoudAt = nil
        finished = false
        silenceLimit = silenceMs > 0 ? Double(silenceMs) / 1000 : 0
        lock.unlock()

        try await manager.reset()
        await manager.setPartialTranscriptCallback { [weak self] text in
            guard let self, !text.isEmpty else { return }
            self.onPartial?(text)
        }

        try configureSession()

        let input = engine.inputNode
        let format = input.inputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw RecognizerError.noInputFormat
        }

        let stream = AsyncStream<AVAudioPCMBuffer>(bufferingPolicy: .unbounded) { continuation in
            self.continuation = continuation
        }

        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            self.noteLoudness(of: buffer)
            // The tap recycles its buffer, so anything handed downstream must be a copy or it
            // gets overwritten mid-inference — which surfaces as randomly corrupted transcripts.
            if let copy = buffer.deepCopy() {
                self.continuation?.yield(copy)
            }
        }

        engine.prepare()
        try engine.start()

        consumeTask = Task { [weak self] in
            for await buffer in stream {
                guard let self, let manager = self.manager else { return }
                do {
                    try await manager.appendAudio(buffer)
                    try await manager.processBufferedAudio()
                } catch {
                    self.onError?(error.localizedDescription)
                }
                await self.endpointIfSilent()
            }
        }
    }

    /// Track whether the user is currently making noise, so the consumer task can decide when
    /// they've stopped. Runs on the audio thread — kept to an RMS sum and a lock.
    private func noteLoudness(of buffer: AVAudioPCMBuffer) {
        let loud = buffer.rms() > speechRms
        guard loud else { return }
        lock.lock()
        heardSpeech = true
        lastLoudAt = Date()
        lock.unlock()
    }

    /// Commit the turn once speech has been followed by `silenceLimit` of quiet. Checked from the
    /// consumer task rather than a timer so it can never fire while inference is mid-flight.
    private func endpointIfSilent() async {
        lock.lock()
        let armed = silenceLimit > 0 && heardSpeech && !finished
        let quietFor = lastLoudAt.map { Date().timeIntervalSince($0) } ?? 0
        let shouldEnd = armed && quietFor >= silenceLimit
        if shouldEnd { finished = true }
        lock.unlock()

        guard shouldEnd else { return }
        await commit(endpointed: true)
    }

    /// End the capture and emit the transcript.
    func stop() async {
        lock.lock()
        let alreadyDone = finished
        finished = true
        lock.unlock()
        guard !alreadyDone else { return }
        await commit(endpointed: false)
    }

    /// End the capture and discard it.
    func abort() async {
        lock.lock()
        finished = true
        lock.unlock()
        teardownAudio()
        try? await manager?.reset()
        clearCallbacks()
    }

    private func commit(endpointed: Bool) async {
        teardownAudio()
        var text = ""
        if let manager {
            text = (try? await manager.finish()) ?? ""
            if text.isEmpty { text = await manager.getPartialTranscript() }
            try? await manager.reset()
        }
        let handler = onFinal
        clearCallbacks()
        handler?(text, endpointed)
    }

    private func teardownAudio() {
        engine.inputNode.removeTap(onBus: 0)
        if engine.isRunning { engine.stop() }
        continuation?.finish()
        continuation = nil
        consumeTask?.cancel()
        consumeTask = nil
        deactivateSession()
    }

    private func clearCallbacks() {
        onPartial = nil
        onFinal = nil
        onError = nil
    }

    // MARK: - Audio session

    /// `PlayAndRecord` + `MixWithOthers` rather than plain `.record`, so an in-flight Kokoro reply
    /// isn't cut off the moment the mic opens and barge-in keeps working. This mirrors what the
    /// Whisper engine did; a `.record` session would silently break spoken replies.
    private func configureSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
            .playAndRecord,
            mode: .default,
            options: [.mixWithOthers, .defaultToSpeaker, .allowBluetooth]
        )
        try session.setActive(true, options: [])
    }

    private func deactivateSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }
}

extension AVAudioPCMBuffer {
    /// Root-mean-square amplitude of the first channel — a cheap speech-vs-silence signal.
    func rms() -> Float {
        guard let channel = floatChannelData?[0], frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(frameLength) {
            let sample = channel[i]
            sum += sample * sample
        }
        return (sum / Float(frameLength)).squareRoot()
    }

    /// A detached copy — a tap's buffer is reused by CoreAudio the moment the callback returns.
    func deepCopy() -> AVAudioPCMBuffer? {
        guard let copy = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameLength) else { return nil }
        copy.frameLength = frameLength
        let channels = Int(format.channelCount)
        if let src = floatChannelData, let dst = copy.floatChannelData {
            for ch in 0..<channels {
                dst[ch].update(from: src[ch], count: Int(frameLength))
            }
            return copy
        }
        if let src = int16ChannelData, let dst = copy.int16ChannelData {
            for ch in 0..<channels {
                dst[ch].update(from: src[ch], count: Int(frameLength))
            }
            return copy
        }
        return nil
    }
}
