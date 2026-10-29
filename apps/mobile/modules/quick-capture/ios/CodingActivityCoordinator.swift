import ActivityKit
import Foundation
import UIKit

/// One combined activity per installation. The narrow credential can only rotate or revoke its own APNs token.
@MainActor public final class CodingActivityCoordinator {
  public static let shared = CodingActivityCoordinator()
  private let store = QuickCaptureStore(service: "com.lucidity.coding-activity", tokenPrefix: "luc_la_")
  private let enabledKey = "lucidity.coding-activity.enabled"
  private let activityKey = "lucidity.coding-activity.id"
  private var tokens: [String: Task<Void, Never>] = [:]
  private var states: [String: Task<Void, Never>] = [:]
  private var account: (user: String, session: String)?
  private var starting = false
  private var currentActivity: Activity<CodingActivityAttributes>? { Activity.activities.first { $0.activityState == .active || $0.activityState == .stale } }
  private var enabled: Bool { UserDefaults.standard.bool(forKey: enabledKey) }
  private func failure(_ message: String) -> NSError { NSError(domain: "CodingActivity", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }

  public func configure(user: String?, session: String?) async throws -> Bool {
    let previous = try store.current()
    account = user.flatMap { u in session.map { (u, $0) } }
    if let previous, previous.userId != user || previous.sessionId != session { await disable() }
    if user == nil || !ActivityAuthorizationInfo().areActivitiesEnabled { await disable() }
    resume()
    return enabled
  }
  public func setEnabled(_ value: Bool) async throws {
    if !value { await disable(); return }
    guard account != nil else { throw failure("Sign in before following coding sessions.") }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { throw failure("Allow Live Activities for Lucidity in iPhone Settings.") }
    UserDefaults.standard.set(true, forKey: enabledKey)
  }
  public func prepare(apiURL: String) throws -> [String: Any] {
    guard enabled, let account,
      Bundle.main.object(forInfoDictionaryKey: "CodingActivityAPIURL") as? String == apiURL else { throw failure("Open Lucidity to reconnect Live Activities.") }
    if currentActivity == nil, let old = try store.current(), old.expiresAt > 0 { _ = try store.clear(); revoke(old) }
    let credential = try store.prepare(userId: account.user, sessionId: account.session, apiURL: apiURL)
    return ["id": credential.id, "token": credential.token, "appId": Bundle.main.bundleIdentifier ?? "",
      "environment": environment(), "expiresAt": credential.expiresAt, "registered": credential.expiresAt > Date().timeIntervalSince1970 * 1000]
  }
  public func start(id: String, computerId: String, expiresAt: Double, stateJSON: String) async throws {
    guard !starting, enabled, let account, let credential = try store.current(), credential.id == id,
      credential.userId == account.user, credential.sessionId == account.session else { return }
    let state = try JSONDecoder().decode(CodingActivityAttributes.ContentState.self, from: Data(stateJSON.utf8))
    guard state.sessions.count <= 3, state.total > 0, state.connected else { return }
    guard try store.activate(id: id, expiresAt: expiresAt) else { return }
    starting = true; defer { starting = false }
    if let activity = currentActivity {
      guard activity.attributes.credentialId == id, activity.attributes.computerId == computerId else {
        await disable(); return
      }
      // APNs owns updates after enrollment. Avoid a delayed foreground response replacing a newer push.
      resume(); if let token = activity.pushToken { Task { await self.upload(token, credential: credential) } }
      return
    }
    guard state.running > 0, UIApplication.shared.applicationState == .active else { return }
    let schemes = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
    let scheme = (schemes?.first?["CFBundleURLSchemes"] as? [String])?.first ?? "lucidity"
    let attributes = CodingActivityAttributes(credentialId: id, accountId: account.user, computerId: computerId, scheme: scheme)
    let content = ActivityContent(state: state, staleDate: Date(timeIntervalSince1970: Double(state.updatedAt + 180)))
    let activity = try Activity.request(attributes: attributes, content: content, pushType: .token)
    UserDefaults.standard.set(activity.id, forKey: activityKey)
    resume()
  }
  public func resume() {
    guard let credential = try? store.current(), enabled else { return }
    if let expected = UserDefaults.standard.string(forKey: activityKey),
      !Activity<CodingActivityAttributes>.activities.contains(where: { $0.id == expected }) {
      // A dismissal can happen while our process is dead. Do not silently recreate it.
      // If we missed a normal end too, asking for opt-in again is the conservative recovery.
      UserDefaults.standard.set(false, forKey: enabledKey)
      UserDefaults.standard.removeObject(forKey: activityKey)
      _ = try? store.clear(); revoke(credential); return
    }
    for activity in Activity<CodingActivityAttributes>.activities where activity.attributes.credentialId == credential.id {
      if tokens[activity.id] == nil {
        tokens[activity.id] = Task { [weak self] in
          for await token in activity.pushTokenUpdates { await self?.upload(token, credential: credential) }
        }
      }
      if states[activity.id] == nil {
        states[activity.id] = Task { [weak self] in
          for await state in activity.activityStateUpdates {
            guard let self else { return }
            guard (try? self.store.current())?.id == credential.id else { return }
            if state == .dismissed {
              // Respect a swipe away; only an explicit opt-in starts following again.
              await self.disable(); return
            }
            if state == .ended {
              UserDefaults.standard.removeObject(forKey: self.activityKey)
              _ = try? self.store.clear(); self.revoke(credential); return
            }
          }
        }
      }
    }
  }
  public func disable() async {
    UserDefaults.standard.set(false, forKey: enabledKey)
    UserDefaults.standard.removeObject(forKey: activityKey)
    for task in tokens.values { task.cancel() }; tokens.removeAll()
    for task in states.values { task.cancel() }; states.removeAll()
    if let credential = try? store.clear() { revoke(credential) }
    for activity in Activity<CodingActivityAttributes>.activities { await activity.end(nil, dismissalPolicy: .immediate) }
  }
  private func upload(_ token: Data, credential: QuickCaptureCredential) async {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    let revisionKey = "lucidity.coding-activity.revision"
    let revision = max(Date().timeIntervalSince1970 * 1000, UserDefaults.standard.double(forKey: revisionKey) + 1).rounded(.up)
    UserDefaults.standard.set(revision, forKey: revisionKey)
    for attempt in 0..<3 {
      guard !Task.isCancelled, enabled, (try? store.current())?.id == credential.id else { return }
      do {
        var request = URLRequest(url: URL(string: credential.apiURL + "/api/coding-activities/token")!)
        request.httpMethod = "PUT"; request.timeoutInterval = 8
        request.setValue("Bearer " + credential.token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["pushToken": hex, "revision": revision])
        let (_, response) = try await URLSession.shared.data(for: request)
        if let response = response as? HTTPURLResponse {
          if response.statusCode == 204 { return }
          if response.statusCode == 401 || response.statusCode == 403 { return }
        }
      } catch { /* Never expose the credential in logs. Foreground retry remains available. */ }
      try? await Task.sleep(for: .seconds(Double(attempt + 1) * 2))
    }
  }
  private func revoke(_ credential: QuickCaptureCredential) {
    Task {
      guard let url = URL(string: credential.apiURL + "/api/coding-activities/credential") else { return }
      var request = URLRequest(url: url); request.httpMethod = "DELETE"; request.timeoutInterval = 8
      request.setValue("Bearer " + credential.token, forHTTPHeaderField: "Authorization")
      _ = try? await URLSession.shared.data(for: request)
    }
  }
  private func environment() -> String {
    #if targetEnvironment(simulator)
    return "sandbox"
    #else
    // Release builds signed for development still use sandbox. Read the actual signed profile.
    if let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
      let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .isoLatin1),
      let start = text.range(of: "<?xml"), let end = text.range(of: "</plist>", range: start.lowerBound..<text.endIndex),
      let xml = String(text[start.lowerBound..<end.upperBound]).data(using: .utf8),
      let profile = try? PropertyListSerialization.propertyList(from: xml, format: nil) as? [String: Any],
      let entitlements = profile["Entitlements"] as? [String: Any], entitlements["aps-environment"] as? String == "development" { return "sandbox" }
    return "production"
    #endif
  }
}
