import AVFoundation
import Foundation

/// Mic capture that hands raw `AVAudioPCMBuffer`s to a consumer without doing any work on the
/// audio thread.
///
/// The tap callback runs on a real-time thread, so it must never block — and ASR inference very
/// much blocks. So the tap only yields into an `AsyncStream` and a separate consuming task does
/// the model work. That split is also what lets us measure whether the model keeps up: if
/// inference is slower than real time the stream backlog grows, and on an A16 that is exactly
/// the failure mode worth catching.
///
/// Both FluidAudio paths we drive resample internally (`AudioConverter.resampleBuffer`), so we
/// deliberately hand over the hardware format untouched rather than converting here — one less
/// place for us to introduce a bug the model then gets blamed for.
final class AudioCapture {
    private let engine = AVAudioEngine()
    private var continuation: AsyncStream<AVAudioPCMBuffer>.Continuation?
    private(set) var capturedSeconds: TimeInterval = 0
    /// When the first buffer landed — i.e. roughly when Start was tapped.
    private(set) var firstBufferAt: Date?
    /// When the user actually started TALKING.
    ///
    /// This, not `firstBufferAt`, is t0 for latency. Measuring from the tap folds the pause
    /// before someone begins reading into the model's score: two runs of the same engine
    /// reported 3536 ms and 2228 ms purely because of how long the reader hesitated, while the
    /// steady-state cadence was ~300 ms in both. A streaming model correctly emits nothing
    /// during silence, so charging it for that silence measures the human, not the model.
    private(set) var firstSpeechAt: Date?

    /// RMS above which a buffer counts as speech rather than room tone. Generous — this only has
    /// to beat silence, and being late by one 23 ms buffer is far cheaper than triggering on a
    /// fan and starting the clock early.
    private let speechRmsThreshold: Float = 0.02

    private let lock = NSLock()

    func start() throws -> AsyncStream<AVAudioPCMBuffer> {
        try configureSession()

        capturedSeconds = 0
        firstBufferAt = nil
        firstSpeechAt = nil

        let input = engine.inputNode
        let format = input.inputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw SpikeError.noInputFormat
        }

        let stream = AsyncStream<AVAudioPCMBuffer>(bufferingPolicy: .unbounded) { continuation in
            self.continuation = continuation
        }

        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            let loud = buffer.rms() > self.speechRmsThreshold
            self.lock.lock()
            let now = Date()
            if self.firstBufferAt == nil { self.firstBufferAt = now }
            if self.firstSpeechAt == nil && loud { self.firstSpeechAt = now }
            self.capturedSeconds += Double(buffer.frameLength) / format.sampleRate
            self.lock.unlock()
            // Copy: the tap reuses its buffer, so handing the original downstream would let it be
            // overwritten mid-inference. This bug reads as random transcript corruption.
            if let copy = buffer.deepCopy() {
                self.continuation?.yield(copy)
            }
        }

        engine.prepare()
        try engine.start()
        return stream
    }

    func stop() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        continuation?.finish()
        continuation = nil
        deactivateSession()
    }

    private func configureSession() throws {
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        // .measurement disables the aggressive input processing (AGC/EQ) that colours the signal.
        // ASR models are trained on clean 16 kHz speech, not on the voice-call pipeline.
        try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
        try session.setActive(true, options: [])
        #endif
    }

    private func deactivateSession() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        #endif
    }

    static func requestPermission() async -> Bool {
        #if os(iOS)
        if #available(iOS 17.0, *) {
            return await AVAudioApplication.requestRecordPermission()
        } else {
            return await withCheckedContinuation { cont in
                AVAudioSession.sharedInstance().requestRecordPermission { cont.resume(returning: $0) }
            }
        }
        #else
        return true
        #endif
    }
}

extension AVAudioPCMBuffer {
    /// Root-mean-square amplitude across the first channel — a cheap speech-vs-silence signal.
    func rms() -> Float {
        guard let channel = floatChannelData?[0], frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(frameLength) {
            let sample = channel[i]
            sum += sample * sample
        }
        return (sum / Float(frameLength)).squareRoot()
    }

    /// A detached copy of this buffer's frames. Needed because a tap's buffer is recycled.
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

    /// Concatenate same-format buffers into one, for the batch engine which wants the whole
    /// utterance at once.
    static func concatenate(_ buffers: [AVAudioPCMBuffer]) -> AVAudioPCMBuffer? {
        guard let first = buffers.first else { return nil }
        let total = buffers.reduce(AVAudioFrameCount(0)) { $0 + $1.frameLength }
        guard total > 0,
              let out = AVAudioPCMBuffer(pcmFormat: first.format, frameCapacity: total)
        else { return nil }

        let channels = Int(first.format.channelCount)
        var offset = AVAudioFrameCount(0)
        for buffer in buffers {
            guard buffer.format.sampleRate == first.format.sampleRate,
                  buffer.format.channelCount == first.format.channelCount else { continue }
            if let src = buffer.floatChannelData, let dst = out.floatChannelData {
                for ch in 0..<channels {
                    dst[ch].advanced(by: Int(offset)).update(from: src[ch], count: Int(buffer.frameLength))
                }
            }
            offset += buffer.frameLength
        }
        out.frameLength = offset
        return out
    }
}

enum SpikeError: LocalizedError {
    case noInputFormat
    case micDenied
    case noAudio

    var errorDescription: String? {
        switch self {
        case .noInputFormat: return "The microphone reported no usable input format."
        case .micDenied: return "Microphone permission was denied — enable it in Settings."
        case .noAudio: return "No audio was captured."
        }
    }
}
