import AppIntents
import Foundation
// Match ExpoModulesProvider's generated import in the same app target.
internal import QuickCapture

/// Compiled in the main app target so Xcode extracts App Intents metadata.
struct QuickCaptureIntent: AppIntent {
  static var title: LocalizedStringResource = "Add Task"
  static var description = IntentDescription("Add a task to your personal Lucidity Inbox.")
  static var openAppWhenRun = false
  static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @Parameter(title: "Task", requestValueDialog: "What would you like to add?")
  var task: String

  static var parameterSummary: some ParameterSummary { Summary("Add \(\.$task) to Lucidity") }

  func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
    let title = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, title.utf16.count <= 500 else {
      throw $task.needsValueError("Enter a task between 1 and 500 characters.")
    }
    let id = try await QuickCaptureClient().addTask(title: title)
    return .result(value: id, dialog: "Added to your Lucidity Inbox.")
  }
}

struct LucidityAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: QuickCaptureIntent(),
      phrases: ["Add a task in \(.applicationName)", "Add a task to \(.applicationName)", "Quick capture in \(.applicationName)"],
      shortTitle: "Add Task",
      systemImageName: "checklist")
  }
}
