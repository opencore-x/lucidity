import AVFoundation
import Darwin
import FluidAudio
import Foundation

private struct Request: Decodable {
    let id: String
    let model: String
    let path: String
    let modelDirectory: String
}

private struct Reply: Encodable {
    let id: String
    var text: String? = nil
    var durationSeconds: Double? = nil
    var error: String? = nil
}

private enum SpeechError: LocalizedError {
    case invalidModel, invalidAudio
    var errorDescription: String? {
        switch self {
        case .invalidModel: return "Unknown Parakeet model."
        case .invalidAudio: return "Use an audio recording between 0 and 300 seconds long."
        }
    }
}

/// The daemon supplies temporary files, never remote paths. Keep only the last model warm.
@main
struct Speech {
    static func main() async {
        // Third-party progress/debug output must never corrupt the protocol channel.
        let output = FileHandle(fileDescriptor: dup(STDOUT_FILENO), closeOnDealloc: true)
        dup2(STDERR_FILENO, STDOUT_FILENO)
        var manager: AsrManager?
        var loadedModel: String?
        while let line = readLine() {
            guard let data = line.data(using: .utf8),
                  let request = try? JSONDecoder().decode(Request.self, from: data) else { continue }
            var reply = Reply(id: request.id)
            do {
                let version: AsrModelVersion
                switch request.model {
                case "v2": version = .v2
                case "v3": version = .v3
                default: throw SpeechError.invalidModel
                }
                let url = URL(fileURLWithPath: request.path)
                let file = try AVAudioFile(forReading: url)
                let duration = Double(file.length) / file.processingFormat.sampleRate
                guard duration.isFinite, duration > 0, duration <= 300 else {
                    throw SpeechError.invalidAudio
                }
                if loadedModel != request.model {
                    manager = nil
                    loadedModel = nil
                    let models = try await AsrModels.downloadAndLoad(
                        to: URL(fileURLWithPath: request.modelDirectory), version: version)
                    let next = AsrManager()
                    try await next.loadModels(models)
                    manager = next
                    loadedModel = request.model
                }
                var decoderState = try TdtDecoderState()
                let result = try await manager!.transcribe(url, decoderState: &decoderState)
                reply.text = result.text.trimmingCharacters(in: .whitespacesAndNewlines)
                reply.durationSeconds = duration
            } catch {
                fputs("[speech] \(error.localizedDescription)\n", stderr)
                reply.error = (error as? SpeechError)?.errorDescription
                    ?? "Could not transcribe the recording. Check the audio file and model download on your computer."
            }
            if let encoded = try? JSONEncoder().encode(reply) {
                output.write(encoded)
                output.write(Data([10]))
            }
        }
    }
}
