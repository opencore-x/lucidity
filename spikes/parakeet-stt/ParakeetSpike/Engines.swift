import AVFoundation
import CoreML
import FluidAudio
import Foundation

/// The engines under test.
///
/// EOU is the one this spike exists for — a true streaming model that decides for itself when
/// you've stopped talking. TDT-CTC-110M is the fallback: a batch model driven over the whole
/// utterance, included so "streaming vs batch" is measured rather than argued about.
enum EngineChoice: String, CaseIterable, Identifiable {
    case eou160
    case eou320
    case eou1280
    case tdtCtc110m

    var id: String { rawValue }

    var title: String {
        switch self {
        case .eou160: return "EOU 160 ms"
        case .eou320: return "EOU 320 ms"
        case .eou1280: return "EOU 1280 ms"
        case .tdtCtc110m: return "TDT-CTC 110M"
        }
    }

    var blurb: String {
        switch self {
        case .eou160: return "streaming · lowest latency"
        case .eou320: return "streaming · the recommended middle"
        case .eou1280: return "streaming · most accurate tier"
        case .tdtCtc110m: return "batch · transcribes on stop"
        }
    }

    var isStreaming: Bool { self != .tdtCtc110m }

    var chunkSize: StreamingChunkSize? {
        switch self {
        case .eou160: return .ms160
        case .eou320: return .ms320
        case .eou1280: return .ms1280
        case .tdtCtc110m: return nil
        }
    }

    /// Download footprint, measured rather than guessed. Roughly half of what comes down is the
    /// uncompiled `.mlpackage` alongside the `.mlmodelc` that actually gets loaded — so the bytes
    /// on the wire are about double the model's real weight, and a shipping integration should
    /// prune the duplicates.
    var approximateDownload: String {
        isStreaming ? "~427 MB (≈214 MB used)" : "~220 MB (≈110 MB used)"
    }
}

/// Streaming engine: Parakeet EOU 120M.
///
/// `process(audioBuffer:)` is what actually drives inference — it resamples to 16 kHz, slices
/// into chunks with 50% overlap and decodes incrementally, firing the partial callback as it
/// goes. It always returns an empty string (the text arrives via callbacks and `finish()`),
/// which is easy to misread as "the model produced nothing".
actor EouEngine {
    private let manager: StreamingEouAsrManager

    init(chunkSize: StreamingChunkSize, debounceMs: Int) {
        self.manager = StreamingEouAsrManager(chunkSize: chunkSize, eouDebounceMs: debounceMs)
    }

    func load(progress: @escaping @Sendable (Double) -> Void) async throws {
        // Passing all three arguments explicitly: a zero-arg `loadModels()` also exists via the
        // protocol conformance, and the overloads are ambiguous enough to be worth dodging.
        try await manager.loadModels(
            to: nil,
            configuration: nil,
            progressHandler: { p in progress(p.fractionCompleted) }
        )
    }

    func onPartial(_ callback: @escaping @Sendable (String) -> Void) async {
        await manager.setPartialCallback(callback)
    }

    func onEndOfUtterance(_ callback: @escaping @Sendable (String) -> Void) async {
        await manager.setEouCallback(callback)
    }

    func process(_ buffer: AVAudioPCMBuffer) async throws {
        _ = try await manager.process(audioBuffer: buffer)
    }

    /// Run one throwaway second of audio through the model so the CoreML graph is built and its
    /// buffers allocated BEFORE the measured run.
    ///
    /// Same lesson Kokoro taught us: the first `forward()` pays a one-time graph-build cost that
    /// otherwise lands squarely inside the first utterance and gets misread as the model being
    /// slow. Discarded, then `reset()` so none of it reaches the real transcript.
    func warmUp() async {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16_000),
              let channel = buffer.floatChannelData?[0]
        else { return }
        buffer.frameLength = 16_000
        // A quiet tone rather than digital silence — silence risks being short-circuited
        // somewhere in the pipeline, which would warm nothing.
        for i in 0..<16_000 {
            channel[i] = 0.05 * sinf(2 * .pi * 220 * Float(i) / 16_000)
        }
        _ = try? await manager.process(audioBuffer: buffer)
        await manager.reset()
    }

    func finish() async throws -> String {
        try await manager.finish()
    }

    /// Must be called before every run after the first. `eouDetected` LATCHES once confirmed and
    /// only `reset()` clears it, so a second run on a reused manager would otherwise report
    /// end-of-utterance instantly — and the accumulated token ids would prepend the previous
    /// run's transcript onto this one's.
    func reset() async {
        await manager.reset()
    }

    func cleanup() async {
        await manager.cleanup()
    }
}

/// Batch engine: Parakeet TDT-CTC-110M. Nothing happens until the whole utterance is handed over.
actor TdtEngine {
    private let manager = AsrManager()
    private var decoderState: TdtDecoderState?

    func load(progress: @escaping @Sendable (Double) -> Void) async throws {
        let models = try await AsrModels.downloadAndLoad(
            version: .tdtCtc110m,
            progressHandler: { p in progress(p.fractionCompleted) }
        )
        try await manager.loadModels(models)
        // The 110M hybrid has ONE decoder layer, not the default 2 — get this wrong and the
        // decoder state is the wrong shape.
        decoderState = TdtDecoderState.make(decoderLayers: await manager.decoderLayerCount)
    }

    func transcribe(_ buffer: AVAudioPCMBuffer) async throws -> String {
        var state = decoderState ?? TdtDecoderState.make(decoderLayers: 1)
        let result = try await manager.transcribe(buffer, decoderState: &state)
        decoderState = state
        return result.text
    }

    /// Same graph-build warm-up as the streaming engine, on a throwaway second of tone.
    func warmUp() async {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16_000),
              let channel = buffer.floatChannelData?[0]
        else { return }
        buffer.frameLength = 16_000
        for i in 0..<16_000 {
            channel[i] = 0.05 * sinf(2 * .pi * 220 * Float(i) / 16_000)
        }
        var throwaway = TdtDecoderState.make(decoderLayers: await manager.decoderLayerCount)
        _ = try? await manager.transcribe(buffer, decoderState: &throwaway)
        await manager.reset()
    }

    func cleanup() async {
        await manager.cleanup()
    }
}
