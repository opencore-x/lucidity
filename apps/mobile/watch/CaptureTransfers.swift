import Foundation
import WatchKit

/// File-backed background uploads can outlive the Watch app's foreground time.
/// Polling results never submits work; lost responses retry the same capture ID.
final class CaptureTransfers: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  static let shared = CaptureTransfers()
  static let identifier = "com.lucidity.watch-capture.upload"
  private var responses: [Int: Data] = [:]
  private var backgroundTasks: [WKURLSessionRefreshBackgroundTask] = []
  private var resultTasks: [Int: Task<Void, Never>] = [:]
  private lazy var session: URLSession = {
    let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
    config.isDiscretionary = false
    config.sessionSendsLaunchEvents = true
    config.timeoutIntervalForResource = 24 * 60 * 60
    return URLSession(configuration: config, delegate: self, delegateQueue: .main)
  }()
  func start() { _ = session }
  func resume(_ task: WKURLSessionRefreshBackgroundTask) { backgroundTasks.append(task); start() }
  @MainActor func upload(capture: WatchCapture, credential: WatchCredential, file: URL) async {
    let tasks = await session.allTasks
    guard CaptureModel.shared.credential?.id == credential.id,
      CaptureModel.shared.captures.contains(where: { $0.id == capture.id && !$0.accepted }) else { return }
    let identity = "\(credential.id)/\(capture.id)"
    guard !tasks.contains(where: { $0.taskDescription == identity }) else { return }
    var request = URLRequest(url: URL(string: credential.apiURL)!.appendingPathComponent("api/watch/captures"))
    request.httpMethod = "POST"
    request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let task = session.uploadTask(with: request, fromFile: file)
    task.taskDescription = identity
    task.resume()
  }
  @MainActor func cancelObsolete() async {
    let tasks = await session.allTasks
    let credentialId = CaptureModel.shared.credential?.id
    for task in tasks {
      if credentialId == nil || !((task.taskDescription ?? "").hasPrefix("\(credentialId!)/")) { task.cancel() }
    }
  }
  func cancel(captureId: String) async {
    for task in await session.allTasks where task.taskDescription?.hasSuffix("/\(captureId)") == true { task.cancel() }
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    var accumulated = responses[dataTask.taskIdentifier] ?? Data()
    guard accumulated.count + data.count <= 32768 else { dataTask.cancel(); return }
    accumulated.append(data); responses[dataTask.taskIdentifier] = accumulated
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let data = responses.removeValue(forKey: task.taskIdentifier) ?? Data()
    guard let identity = task.taskDescription else { return }
    let parts = identity.split(separator: "/").map(String.init)
    guard parts.count == 2 else { return }
    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    resultTasks[task.taskIdentifier] = Task { @MainActor in
      CaptureModel.shared.received(captureId: parts[1], credentialId: parts[0], status: status, data: data, failed: error != nil)
      self.resultTasks.removeValue(forKey: task.taskIdentifier)
    }
  }
  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    // Queue after result persistence, before surrendering the background budget.
    let pending = Array(resultTasks.values)
    Task { @MainActor in
      for result in pending { await result.value }
      for task in self.backgroundTasks { task.setTaskCompletedWithSnapshot(false) }
      self.backgroundTasks.removeAll()
    }
  }
}
