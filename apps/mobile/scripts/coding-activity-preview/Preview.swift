import ActivityKit
import SwiftUI

@main struct PreviewApp: App {
  @State private var preview: CodingActivityAttributes.ContentState?
  private let attributes = CodingActivityAttributes(credentialId: "preview", accountId: "sample", computerId: "sample", scheme: "lucidity-preview")
  @State private var message = "Starting sample sessions…"
  var body: some Scene {
    WindowGroup {
      VStack(spacing: 20) {
        Text("Coding activity preview").font(.title)
        if let preview {
          CodingActivityCard(attributes: attributes, state: preview, stale: !preview.connected)
            .frame(maxWidth: .infinity).background(Color(.secondarySystemBackground)).clipShape(RoundedRectangle(cornerRadius: 24))
        }
        Text(message).font(.caption)
        Text("Synthetic sessions. No account, daemon or APNs connection.").foregroundStyle(.secondary)
      }.padding().task {
        for _ in 0..<20 where UIApplication.shared.applicationState != .active { try? await Task.sleep(for: .milliseconds(200)) }
        for activity in Activity<CodingActivityAttributes>.activities { await activity.end(nil, dismissalPolicy: .immediate) }
        let now = Int(Date().timeIntervalSince1970)
        let sessions = [
          CodingActivityAttributes.Session(id: UUID().uuidString, repoId: "lucidity", workerId: UUID().uuidString, title: "Lock Screen activity", phase: "needs_input", startedAt: now, updatedAt: now),
          CodingActivityAttributes.Session(id: UUID().uuidString, repoId: "lucidity", workerId: UUID().uuidString, title: "Android notifications", phase: "command", startedAt: now, updatedAt: now),
          CodingActivityAttributes.Session(id: UUID().uuidString, repoId: "dashboard", workerId: UUID().uuidString, title: "Widget improvements", phase: "editing", startedAt: now, updatedAt: now),
        ]
        let stale = ProcessInfo.processInfo.arguments.contains("--stale")
        let state = CodingActivityAttributes.ContentState(sessions: sessions, total: 5, running: 4, attention: 1, connected: !stale, updatedAt: now)
        preview = state
        do {
          let activity = try Activity.request(attributes: CodingActivityAttributes(credentialId: "preview", accountId: "sample", computerId: "sample", scheme: "lucidity-preview"),
            content: ActivityContent(state: state, staleDate: Date().addingTimeInterval(stale ? -1 : 180)), pushType: nil)
          message = "Activity created: \(activity.id). Return to the Lock Screen."
        } catch { message = error.localizedDescription }
      }
    }
  }
}
