import Foundation
import XCTest
@testable import QuickCapture

private final class MemoryStore: QuickCaptureCredentialStore, @unchecked Sendable {
  var credential: QuickCaptureCredential? = QuickCaptureCredential(
    id: UUID().uuidString, token: "test-only-capability", userId: "alice", sessionId: "session-alice",
    apiURL: "https://api.example.test", installationId: "install",
    expiresAt: Date().timeIntervalSince1970 * 1000 + 86400_000)
  func current() throws -> QuickCaptureCredential? { credential }
}

private final class StubURLProtocol: URLProtocol {
  static var headers: [String: String] = [:]
  static var handler: ((URLRequest) throws -> (Int, Data))!
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func startLoading() {
    do {
      let (status, data) = try Self.handler(request)
      let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: Self.headers)!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: data)
      client?.urlProtocolDidFinishLoading(self)
    } catch { client?.urlProtocol(self, didFailWithError: error) }
  }
  override func stopLoading() {}
}

final class QuickCaptureTests: XCTestCase {
  private var session: URLSession!
  private var store: MemoryStore!
  private var client: QuickCaptureClient!
  private let taskID = "01900000-0000-7000-8000-000000000001"

  override func setUp() {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StubURLProtocol.self]
    session = URLSession(configuration: config)
    store = MemoryStore()
    client = QuickCaptureClient(session: session, store: store)
  }
  override func tearDown() { session.invalidateAndCancel(); StubURLProtocol.handler = nil; StubURLProtocol.headers = [:] }

  private func body(_ request: URLRequest) throws -> [String: Any] {
    var data = request.httpBody ?? Data()
    if let stream = request.httpBodyStream {
      stream.open(); defer { stream.close() }
      var buffer = [UInt8](repeating: 0, count: 1024)
      while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count <= 0 { break }
        data.append(buffer, count: count)
      }
    }
    return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
  }

  func testConfirmedCaptureUsesPrivateEndpointAndTrimmedTitle() async throws {
    StubURLProtocol.handler = { request in
      XCTAssertEqual(request.url?.absoluteString, "https://api.example.test/api/quick-capture/tasks")
      XCTAssertEqual(request.httpMethod, "POST")
      XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-only-capability")
      let payload = try self.body(request)
      XCTAssertEqual(payload["title"] as? String, "Buy milk")
      XCTAssertNotNil(UUID(uuidString: try XCTUnwrap(payload["operationId"] as? String)))
      let context = try XCTUnwrap(payload["captureContext"] as? [String: String])
      XCTAssertEqual(context["source"], "shortcut")
      XCTAssertEqual(context["timeZone"], TimeZone.current.identifier)
      XCTAssertNotNil(ISO8601DateFormatter().date(from: try XCTUnwrap(context["capturedAt"])))
      return (200, Data("{\"id\":\"\(self.taskID)\"}".utf8))
    }
    let result = try await client.addTask(title: "  Buy milk\n")
    XCTAssertEqual(result, taskID)
  }

  func testLostResponseRetriesExactlyTheSameOperation() async throws {
    var bodies: [[String: Any]] = []
    StubURLProtocol.handler = { request in
      bodies.append(try self.body(request))
      if bodies.count == 1 { throw URLError(.timedOut) }
      return (200, Data("{\"id\":\"\(self.taskID)\"}".utf8))
    }
    _ = try await client.addTask(title: "Retry safely")
    XCTAssertEqual(bodies.count, 2)
    XCTAssertEqual(bodies[0] as NSDictionary, bodies[1] as NSDictionary)
  }

  func testServiceFailureRetriesOnceWithoutClaimingSuccess() async {
    var count = 0
    StubURLProtocol.handler = { _ in count += 1; return (503, Data()) }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.notConfirmed { } catch { XCTFail("\(error)") }
    XCTAssertEqual(count, 2)
  }

  func testUnauthorizedDoesNotRetryOrClaimSuccess() async {
    var count = 0
    StubURLProtocol.handler = { _ in count += 1; return (401, Data()) }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.signIn { } catch { XCTFail("\(error)") }
    XCTAssertEqual(count, 1)
  }

  func testMissingAndExpiredSignInNeverSend() async {
    StubURLProtocol.handler = { _ in XCTFail("Must not send"); return (200, Data()) }
    store.credential?.expiresAt = 0
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.signIn { } catch { XCTFail("\(error)") }
    store.credential = nil
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.signIn { } catch { XCTFail("\(error)") }
  }

  func testAccountChangeStopsRetry() async {
    var count = 0
    StubURLProtocol.handler = { _ in count += 1; self.store.credential = nil; throw URLError(.timedOut) }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.accountChanged { } catch { XCTFail("\(error)") }
    XCTAssertEqual(count, 1)
  }

  func testInvalidTitleAndInvalidAcknowledgmentNeverClaimSuccess() async {
    StubURLProtocol.handler = { _ in XCTFail("Must not send"); return (200, Data()) }
    for title in ["  \n", String(repeating: "x", count: 501)] {
      do { _ = try await client.addTask(title: title); XCTFail("Must fail") }
      catch QuickCaptureError.invalidTitle { } catch { XCTFail("\(error)") }
    }
    StubURLProtocol.handler = { _ in (200, Data("{\"id\":\"invalid\"}".utf8)) }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.notConfirmed { } catch { XCTFail("\(error)") }
  }

  func testOfflineAndCancellationGiveAccurateErrors() async {
    StubURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.unavailable { } catch { XCTFail("\(error)") }
    StubURLProtocol.handler = { _ in throw URLError(.cancelled) }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch is CancellationError { } catch { XCTFail("\(error)") }
  }

  func testGoingOfflineAfterALostResponseStillReportsUncertainDelivery() async {
    var count = 0
    StubURLProtocol.handler = { _ in
      count += 1
      throw URLError(count == 1 ? .timedOut : .notConnectedToInternet)
    }
    do { _ = try await client.addTask(title: "Task"); XCTFail("Must fail") }
    catch QuickCaptureError.notConfirmed { } catch { XCTFail("\(error)") }
    XCTAssertEqual(count, 2)
  }


  func testLegacyAPIRejectsMetadataThenAcceptsTheSameOperationWithoutIt() async throws {
    var payloads: [[String: Any]] = []
    StubURLProtocol.handler = { request in
      payloads.append(try self.body(request))
      if payloads.count == 1 { return (400, Data()) }
      return (200, Data("{\"id\":\"\(self.taskID)\"}".utf8))
    }
    let result = try await client.addTask(title: "Buy milk")
    XCTAssertEqual(result, taskID)
    XCTAssertEqual(payloads.count, 2)
    XCTAssertNotNil(payloads[0]["captureContext"])
    XCTAssertNil(payloads[1]["captureContext"])
    XCTAssertEqual(payloads[0]["operationId"] as? String, payloads[1]["operationId"] as? String)
    XCTAssertEqual(payloads[0]["title"] as? String, payloads[1]["title"] as? String)
  }

  func testLegacyFallbackKeepsItsBodyOnASubsequentNetworkRetry() async throws {
    var payloads: [[String: Any]] = []
    StubURLProtocol.handler = { request in
      payloads.append(try self.body(request))
      if payloads.count == 1 { return (400, Data()) }
      if payloads.count == 2 { return (503, Data()) }
      return (200, Data("{\"id\":\"\(self.taskID)\"}".utf8))
    }
    _ = try await client.addTask(title: "Buy milk")
    XCTAssertEqual(payloads.count, 3)
    XCTAssertEqual(payloads[1] as NSDictionary, payloads[2] as NSDictionary)
  }

  func testUncertainDeliveryNeverChangesThePayloadForALegacyAPI() async {
    var payloads: [[String: Any]] = []
    StubURLProtocol.handler = { request in
      payloads.append(try self.body(request))
      if payloads.count == 1 { throw URLError(.timedOut) }
      return (400, Data())
    }
    do { _ = try await client.addTask(title: "Buy milk"); XCTFail("Must remain uncertain") }
    catch QuickCaptureError.notConfirmed { } catch { XCTFail("\(error)") }
    XCTAssertEqual(payloads.count, 2)
    XCTAssertEqual(payloads[0] as NSDictionary, payloads[1] as NSDictionary)
  }

  func testNewAPIValidationErrorsDoNotStripMetadataAndRetry() async {
    var count = 0
    StubURLProtocol.headers = ["X-Lucidity-Capture-Context": "1"]
    StubURLProtocol.handler = { _ in count += 1; return (400, Data()) }
    do { _ = try await client.addTask(title: "Buy milk"); XCTFail("Must fail validation") }
    catch QuickCaptureError.invalidTitle { } catch { XCTFail("\(error)") }
    XCTAssertEqual(count, 1)
  }

  func testKeychainSurvivesRestartButNotAccountSwitchSignOutOrReinstall() throws {
    let name = "com.lucidity.tests.quick-capture.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: name)!
    let keychain = QuickCaptureStore(defaults: defaults, service: name)
    defer { _ = try? keychain.clear(); defaults.removePersistentDomain(forName: name) }
    let first = try keychain.prepare(userId: "alice", sessionId: "session-a", apiURL: "https://api.example.test")
    XCTAssertTrue(first.token.hasPrefix("luc_qc_"))
    XCTAssertEqual(first.token.count, 71)
    let expiry = Date().timeIntervalSince1970 * 1000 + 86400_000
    XCTAssertTrue(try keychain.activate(id: first.id, expiresAt: expiry))
    let restarted = QuickCaptureStore(defaults: defaults, service: name)
    XCTAssertEqual(try restarted.current()?.id, first.id)
    XCTAssertEqual(try restarted.prepare(userId: "alice", sessionId: "session-a", apiURL: "https://api.example.test").expiresAt, expiry)
    let next = try restarted.prepare(userId: "bob", sessionId: "session-b", apiURL: "https://api.example.test")
    XCTAssertNotEqual(next.id, first.id)
    XCTAssertEqual(next.expiresAt, 0)
    XCTAssertFalse(try restarted.activate(id: first.id, expiresAt: expiry))
    _ = try restarted.clear()
    XCTAssertNil(try restarted.current())
    _ = try restarted.prepare(userId: "alice", sessionId: "session-a", apiURL: "https://api.example.test")
    defaults.removePersistentDomain(forName: name)
    XCTAssertNil(try restarted.current())
  }
}
