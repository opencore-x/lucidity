import Foundation
import NaturalLanguage

// Bounded evaluation only: serialized on-device inference over a supplied synthetic corpus.
let input = FileHandle.standardInput.readDataToEndOfFile()
let texts = try JSONDecoder().decode([String].self, from: input)
let start = Date()
guard let model = NLEmbedding.sentenceEmbedding(for: .english) else {
  FileHandle.standardError.write(Data("English sentence embedding is not installed.\n".utf8))
  exit(2)
}
let loadMs = Date().timeIntervalSince(start) * 1000
var vectors: [[Double]] = []
var times: [Double] = []
for text in texts {
  let began = Date()
  guard let vector = model.vector(for: text) else { exit(3) }
  vectors.append(vector)
  times.append(Date().timeIntervalSince(began) * 1000)
}
let result: [String: Any] = ["engine": "Apple NaturalLanguage English sentence embedding", "revision": model.revision,
  "dimension": model.dimension, "loadMs": loadMs, "inferenceMs": times, "vectors": vectors,
  "os": ProcessInfo.processInfo.operatingSystemVersionString]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
