import XCTest
@testable import WatchCaptureCore

final class CaptureTests: XCTestCase {
  func withOutbox(_ run: (CaptureOutbox, URL) throws -> Void) throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try run(CaptureOutbox(directory: root), root)
  }
  func credential(id: String = UUID().uuidString.lowercased()) -> WatchCredential {
    WatchCredential(id: id, token: "luc_wc_" + String(repeating: "a", count: 64), userId: "user", sessionId: "session", apiURL: "https://example.com", expiresAt: Date().addingTimeInterval(3600).timeIntervalSince1970 * 1000)
  }
  func testOutboxSurvivesRestartAndRetriesSameID() throws {
    try withOutbox { outbox, root in
      let source = root.appendingPathComponent("source"); try Data([1,2,3]).write(to: source)
      let auth = credential()
      let capture = try outbox.enqueue(recording: source, credential: auth)
      let restored = try CaptureOutbox(directory: root)
      XCTAssertEqual(restored.captures, [capture])
      let first = try Data(contentsOf: restored.prepareUpload(capture, credential: auth))
      let second = try Data(contentsOf: restored.prepareUpload(capture, credential: auth))
      let firstJSON = try JSONSerialization.jsonObject(with: first) as! NSDictionary
      XCTAssertEqual(firstJSON, try JSONSerialization.jsonObject(with: second) as! NSDictionary)
      XCTAssertEqual(firstJSON["captureId"] as? String, capture.id)
      XCTAssertThrowsError(try restored.prepareUpload(capture, credential: credential()))
    }
  }
  func testAcknowledgedWorkCannotBeResubmittedAndLateAckCannotUndoDone() throws {
    try withOutbox { outbox, root in
      let source = root.appendingPathComponent("source"); try Data([1]).write(to: source)
      let auth = credential(); let capture = try outbox.enqueue(recording: source, credential: auth)
      let done = CaptureReceipt(captureId: capture.id, state: "done", transcript: "test", result: "Added task", message: nil, updatedAt: "2026-09-22T00:00:00Z")
      XCTAssertThrowsError(try outbox.accept(done, credentialId: credential().id))
      try outbox.accept(done, credentialId: auth.id)
      XCTAssertFalse(FileManager.default.fileExists(atPath: outbox.audioURL(capture.id).path))
      XCTAssertThrowsError(try outbox.prepareUpload(outbox.captures[0], credential: auth))
      try outbox.accept(CaptureReceipt(captureId: capture.id, state: "queued", transcript: nil, result: nil, message: nil, updatedAt: done.updatedAt), credentialId: auth.id)
      XCTAssertEqual(outbox.captures[0].receipt, done)
    }
  }
  func testCorruptIndexFailsClosed() throws {
    try withOutbox { _, root in
      try Data("corrupt".utf8).write(to: root.appendingPathComponent("captures.json"))
      XCTAssertThrowsError(try CaptureOutbox(directory: root))
    }
  }
}
