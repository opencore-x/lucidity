import Foundation

/// Main-thread metadata query, kept alive to notice Mac/Files/iCloud changes.
/// A completed initial query can validly be empty; a timeout cannot.
final class VaultMetadata {
  private var query: NSMetadataQuery?
  private var observers: [NSObjectProtocol] = []
  private var key: String?
  private var gathered = false
  private var pending: [(Result<[URL], Error>) -> Void] = []
  var onChange: (() -> Void)?

  func load(root: URL, session: String, completion: @escaping (Result<[URL], Error>) -> Void) {
    dispatchPrecondition(condition: .onQueue(.main))
    if key != session { invalidate(); key = session }
    if gathered { completion(.success(urls())); return }
    pending.append(completion)
    if query != nil { return }
    let next = NSMetadataQuery()
    next.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
    // Include attachments and cloud-only placeholders; callers filter by kind.
    next.predicate = NSPredicate(value: true)
    next.notificationBatchingInterval = 0.5
    query = next
    observers.append(NotificationCenter.default.addObserver(forName: .NSMetadataQueryDidFinishGathering, object: next, queue: .main) { [weak self] _ in
      guard let self else { return }
      self.gathered = true
      self.finish(.success(self.urls()))
    })
    observers.append(NotificationCenter.default.addObserver(forName: .NSMetadataQueryDidUpdate, object: next, queue: .main) { [weak self] _ in
      self?.onChange?()
    })
    guard next.start() else { invalidate(error: VaultFailure.unavailable); return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self, weak next] in
      guard let self, self.query === next, !self.gathered else { return }
      self.invalidate(error: VaultFailure.downloading)
    }
  }

  func invalidate(error: Error = VaultFailure.changed) {
    dispatchPrecondition(condition: .onQueue(.main))
    query?.stop()
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
    query = nil
    key = nil
    gathered = false
    finish(.failure(error))
  }

  private func urls() -> [URL] {
    guard let query else { return [] }
    query.disableUpdates()
    defer { query.enableUpdates() }
    return query.results.compactMap { ($0 as? NSMetadataItem)?.value(forAttribute: NSMetadataItemURLKey) as? URL }
  }

  private func finish(_ result: Result<[URL], Error>) {
    let callbacks = pending
    pending.removeAll()
    callbacks.forEach { $0(result) }
  }
}
