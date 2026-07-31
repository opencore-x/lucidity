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
    /// Set when the very first buffer lands — the honest t0 for latency, since pressing the
    /// button also pays for session activation and model warm-up.
    private(set) var firstBufferAt: Date?

    private let lock = NSLock()

    func start() throws -> AsyncStream<AVAudioPCMBuffer> {
        try configureSession()

        capturedSeconds = 0
        firstBufferAt = nil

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
            self.lock.lock()
            if self.firstBufferAt == nil { self.firstBufferAt = Date() }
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
