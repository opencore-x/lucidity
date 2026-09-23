import Foundation

public struct QuickCaptureClient {
  private let session: URLSession
  private let store: any QuickCaptureCredentialStore

  public init(session: URLSession = .shared, store: any QuickCaptureCredentialStore = QuickCaptureStore.shared) {
    self.session = session
    self.store = store
  }

  public func addTask(title: String) async throws -> String {
    let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, title.utf16.count <= 500 else { throw QuickCaptureError.invalidTitle }
    guard let credential = try store.current(), credential.expiresAt > Date().timeIntervalSince1970 * 1000,
      let base = URL(string: credential.apiURL), ["https", "http"].contains(base.scheme), base.host != nil
    else { throw QuickCaptureError.signIn }
    let operationId = UUID().uuidString.lowercased()
    var request = URLRequest(url: base.appendingPathComponent("api/quick-capture/tasks"))
    request.httpMethod = "POST"
    request.timeoutInterval = 8
    request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: [
      "operationId": operationId, "title": title,
      "captureContext": [
        "capturedAt": ISO8601DateFormatter().string(from: Date()),
        "timeZone": TimeZone.current.identifier,
        "source": "shortcut",
      ],
    ])

    // Retry once with the SAME operation ID. A lost response cannot duplicate
    // the task; the server commits its receipt and the task atomically.
    var deliveryUncertain = false
    var networkRetries = 0
    var usedLegacyFallback = false
    while true {
      guard try store.current()?.id == credential.id else { throw QuickCaptureError.accountChanged }
      do {
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw QuickCaptureError.notConfirmed }
        if response.statusCode == 401 || response.statusCode == 403 { throw QuickCaptureError.signIn }
        if response.statusCode == 400 {
          // Old/rolled-back APIs strictly reject captureContext before inserting.
          // Change the payload only after a definite rejection, never after a
          // timeout/5xx that may already have committed this operation ID.
          if !usedLegacyFallback && !deliveryUncertain && response.value(forHTTPHeaderField: "X-Lucidity-Capture-Context") == nil {
            usedLegacyFallback = true
            request.httpBody = try JSONSerialization.data(withJSONObject: ["operationId": operationId, "title": title])
            continue
          }
          if deliveryUncertain { throw QuickCaptureError.notConfirmed }
          throw QuickCaptureError.invalidTitle
        }
        if response.statusCode == 409 { throw QuickCaptureError.notConfirmed }
        if response.statusCode >= 500, networkRetries == 0 { deliveryUncertain = true; networkRetries += 1; continue }
        guard response.statusCode == 200,
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let id = json["id"] as? String, UUID(uuidString: id) != nil
        else { throw QuickCaptureError.notConfirmed }
        return id
      } catch let error as URLError {
        if error.code == .cancelled { throw CancellationError() }
        let couldNotConnect = error.code == .notConnectedToInternet || error.code == .cannotFindHost || error.code == .cannotConnectToHost
        if !couldNotConnect { deliveryUncertain = true }
        if networkRetries == 0 { networkRetries += 1; continue }
        if couldNotConnect && !deliveryUncertain {
          throw QuickCaptureError.unavailable
        }
        throw QuickCaptureError.notConfirmed
      }
    }
  }
}
