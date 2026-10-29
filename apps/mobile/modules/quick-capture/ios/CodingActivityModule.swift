import ExpoModulesCore
import UIKit

public class CodingActivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CodingActivity")
    AsyncFunction("configure") { (user: String?, session: String?) -> Bool in
      try await CodingActivityCoordinator.shared.configure(user: user, session: session)
    }
    AsyncFunction("setEnabled") { (enabled: Bool) in try await CodingActivityCoordinator.shared.setEnabled(enabled) }
    AsyncFunction("prepare") { (apiURL: String) -> [String: Any] in try await CodingActivityCoordinator.shared.prepare(apiURL: apiURL) }
    AsyncFunction("start") { (id: String, computerId: String, expiresAt: Double, state: String) in
      try await CodingActivityCoordinator.shared.start(id: id, computerId: computerId, expiresAt: expiresAt, stateJSON: state)
    }
    AsyncFunction("disable") { await CodingActivityCoordinator.shared.disable() }
  }
}
public class CodingActivityAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    Task { @MainActor in CodingActivityCoordinator.shared.resume() }; return true
  }
}
