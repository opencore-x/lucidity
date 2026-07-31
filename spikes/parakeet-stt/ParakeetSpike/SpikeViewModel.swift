import AVFoundation
import Combine
import Foundation

@MainActor
final class SpikeViewModel: ObservableObject {
    enum Phase: Equatable {
        case idle
        case loading(Double)
        case ready
        case recording
        case finishing
        case done
        case failed(String)
    }

    @Published var engine: EngineChoice = .eou320
    @Published var script: ReferenceScript = .jargon
    @Published private(set) var phase: Phase = .idle
    @Published private(set) var partialText: String = ""
    @Published private(set) var metrics = RunMetrics()
    /// Set when the model itself decided the turn was over — the headline capability.
    @Published private(set) var eouFired = false

    private var capture: AudioCapture?
    private var eouEngine: EouEngine?
    private var tdtEngine: TdtEngine?
    private var consumeTask: Task<Void, Never>?
    private var memoryTask: Task<Void, Never>?
    private var batchBuffers: [AVAudioPCMBuffer] = []

    private var audioStart: Date?
    private var lastTextChange: Date?
    private var loadedEngine: EngineChoice?
    /// Cold-start cost of the currently-loaded engine. Kept OUTSIDE `metrics` because that gets
    /// reset per run, while the model is loaded once and reused across several runs.
    private var lastModelLoadSeconds: TimeInterval?
    private var lastModelDownloadSeconds: TimeInterval?
    /// Timestamp of the last download-progress callback, used to draw the line between "fetching
    /// 427 MB" and "compiling it into CoreML".
    private var lastDownloadFinishedAt: Date?

    var isBusy: Bool {
        switch phase {
        case .loading, .recording, .finishing: return true
        default: return false
        }
    }

    var needsLoad: Bool { loadedEngine != engine }

    // MARK: - Model loading

    func loadModel() async {
        guard !isBusy else { return }
        phase = .loading(0)
        metrics = RunMetrics()
        partialText = ""
        eouFired = false

        let started = Date()
        // A cached model fires no progress callbacks at all, so this stays nil and the whole
        // elapsed time is correctly attributed to load rather than download.
        lastDownloadFinishedAt = nil
        do {
            if let chunk = engine.chunkSize {
                let eng = EouEngine(chunkSize: chunk, debounceMs: 1280)
                try await eng.load(progress: { [weak self] fraction in
                    Task { @MainActor in self?.noteProgress(fraction) }
                })
                eouEngine = eng
                tdtEngine = nil
                await eng.warmUp()
            } else {
                let eng = TdtEngine()
                try await eng.load(progress: { [weak self] fraction in
                    Task { @MainActor in self?.noteProgress(fraction) }
                })
                tdtEngine = eng
                eouEngine = nil
                await eng.warmUp()
            }
            let finished = Date()
            if let downloadEnd = lastDownloadFinishedAt {
                lastModelDownloadSeconds = downloadEnd.timeIntervalSince(started)
                lastModelLoadSeconds = finished.timeIntervalSince(downloadEnd)
            } else {
                lastModelDownloadSeconds = nil
                lastModelLoadSeconds = finished.timeIntervalSince(started)
            }
            metrics.modelDownloadSeconds = lastModelDownloadSeconds
            metrics.modelLoadSeconds = lastModelLoadSeconds
            loadedEngine = engine
            phase = .ready
        } catch {
            phase = .failed(describe(error))
        }
    }

    /// Every download-progress callback moves this forward, so whatever the last one was marks the
    /// end of the fetch — everything after it is CoreML compile plus warm-up.
    private func noteProgress(_ fraction: Double) {
        lastDownloadFinishedAt = Date()
        phase = .loading(fraction)
    }

    // MARK: - Recording

    func start() async {
        guard case .ready = phase else { return }

        guard await AudioCapture.requestPermission() else {
            phase = .failed(SpikeError.micDenied.localizedDescription)
            return
        }

        metrics = RunMetrics()
        metrics.engine = engine.title
        metrics.script = script.title
        metrics.reference = script.text
        metrics.modelLoadSeconds = lastModelLoadSeconds
        metrics.modelDownloadSeconds = lastModelDownloadSeconds
        metrics.baselineMemoryMB = MemoryProbe.footprintMB()
        partialText = ""
        eouFired = false
        audioStart = nil
        lastTextChange = nil
        batchBuffers = []

        // Wire the streaming callbacks BEFORE any audio flows, or the first partials are dropped.
        if let eouEngine {
            await eouEngine.reset()
            await eouEngine.onPartial { [weak self] text in
                Task { @MainActor in self?.handlePartial(text) }
            }
            await eouEngine.onEndOfUtterance { [weak self] text in
                Task { @MainActor in await self?.handleEou(text) }
            }
        }

        let capture = AudioCapture()
        self.capture = capture

        do {
            let stream = try capture.start()
            phase = .recording
            startMemorySampling()

            consumeTask = Task { [weak self] in
                for await buffer in stream {
                    guard let self else { return }
                    await self.consume(buffer)
                }
            }
        } catch {
            phase = .failed(describe(error))
        }
    }

    private func consume(_ buffer: AVAudioPCMBuffer) async {
        if audioStart == nil {
            audioStart = capture?.firstBufferAt ?? Date()
            metrics.audioStart = audioStart
        }
        if let eouEngine {
            do {
                try await eouEngine.process(buffer)
            } catch {
                phase = .failed(describe(error))
            }
        } else {
            // Batch engine: hold everything until stop.
            batchBuffers.append(buffer)
        }
    }

    private func handlePartial(_ text: String) {
        guard case .recording = phase, !text.isEmpty else { return }
        // Latency is measured from the first SPEECH, not the first buffer — see
        // `AudioCapture.firstSpeechAt`. Falling back to the buffer time only matters if a partial
        // somehow arrives before any loud frame, which would itself be worth seeing.
        guard let origin = capture?.firstSpeechAt ?? audioStart else { return }
        let now = Date()
        let elapsed = now.timeIntervalSince(origin)

        if metrics.firstPartialLatency == nil {
            metrics.firstPartialLatency = elapsed
            if let tap = audioStart, let speech = capture?.firstSpeechAt {
                metrics.leadInSilence = speech.timeIntervalSince(tap)
            }
        }
        if text != partialText {
            lastTextChange = now
        }
        metrics.partials.append(PartialSample(elapsed: elapsed, text: text))
        partialText = text
    }

    private func handleEou(_ text: String) async {
        guard case .recording = phase else { return }
        guard let origin = capture?.firstSpeechAt ?? audioStart else { return }
        let now = Date()
        eouFired = true
        metrics.eouFiredAt = now.timeIntervalSince(origin)
        if let lastTextChange {
            metrics.eouTrailingSilence = now.timeIntervalSince(lastTextChange)
        }
        // The whole point of EOU is that the user doesn't have to tap to end the turn — so honour
        // it and close the run automatically.
        await stop()
    }

    func stop() async {
        guard case .recording = phase else { return }
        phase = .finishing

        capture?.stop()
        consumeTask?.cancel()
        consumeTask = nil
        metrics.totalAudioSeconds = capture?.capturedSeconds

        do {
            if let eouEngine {
                let final = try await eouEngine.finish()
                metrics.finalText = final.isEmpty ? partialText : final
            } else if let tdtEngine {
                guard let combined = AVAudioPCMBuffer.concatenate(batchBuffers) else {
                    throw SpikeError.noAudio
                }
                let started = Date()
                let text = try await tdtEngine.transcribe(combined)
                // For a batch engine "first partial" is meaningless — the entire wait IS the
                // latency, so record it as such rather than leaving a misleading dash.
                metrics.firstPartialLatency = Date().timeIntervalSince(started)
                metrics.finalText = text
            }
            metrics.peakMemoryMB = max(metrics.peakMemoryMB ?? 0, MemoryProbe.footprintMB() ?? 0)
            phase = .done
        } catch {
            phase = .failed(describe(error))
        }

        memoryTask?.cancel()
        memoryTask = nil
        batchBuffers = []
    }

    func reset() {
        partialText = ""
        eouFired = false
        metrics = RunMetrics()
        phase = loadedEngine == nil ? .idle : .ready
    }

    // MARK: - Instrumentation

    private func startMemorySampling() {
        memoryTask = Task { [weak self] in
            while !Task.isCancelled {
                if let mb = MemoryProbe.footprintMB() {
                    await MainActor.run {
                        guard let self else { return }
                        self.metrics.peakMemoryMB = max(self.metrics.peakMemoryMB ?? 0, mb)
                    }
                }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
        }
    }

    private func describe(_ error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? String(describing: error)
    }
}
