import UIKit
import ExpoModulesCore
import WatchConnectivity

/// Watch credentials are separate from App Intent and general API credentials.
/// Only the paired Watch receives them through Apple's WatchConnectivity channel.
final class WatchCaptureConnection: NSObject, WCSessionDelegate, @unchecked Sendable {
  static let shared = WatchCaptureConnection()
  let store = QuickCaptureStore(service: "com.lucidity.watch-capture", tokenPrefix: "luc_wc_")
  func start() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    if WCSession.default.activationState == .notActivated { WCSession.default.activate() }
  }
  func publish() {
    start()
    guard WCSession.default.activationState == .activated, WCSession.default.isWatchAppInstalled else { return }
    do {
      let context: [String: Any]
      if let credential = try store.current(), credential.expiresAt > Date().timeIntervalSince1970 * 1000 {
        context = ["watchCapture": credential.dictionary]
      } else { context = ["watchCaptureDisabled": true] }
      try WCSession.default.updateApplicationContext(context)
    } catch { /* A locked keychain must not publish an old or partial credential. */ }
  }
  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) { publish() }
  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
  func sessionWatchStateDidChange(_ session: WCSession) { publish() }
  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    publish()
    replyHandler(["ok": true])
  }
}

public class WatchCaptureAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    WatchCaptureConnection.shared.start()
    return false
  }
}

public class WatchCaptureModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WatchCapture")
    Function("prepareAccount") { (userId: String, sessionId: String, apiURL: String) -> [String: Any] in
      guard Bundle.main.object(forInfoDictionaryKey: "QuickCaptureAPIURL") as? String == apiURL else { throw QuickCaptureError.storage }
      let connection = WatchCaptureConnection.shared
      let credential = try connection.store.prepare(userId: userId, sessionId: sessionId, apiURL: apiURL)
      connection.publish()
      return credential.dictionary
    }
    Function("activateCredential") { (id: String, expiresAt: Double) -> Bool in
      let connection = WatchCaptureConnection.shared
      let activated = try connection.store.activate(id: id, expiresAt: expiresAt)
      connection.publish()
      return activated
    }
    Function("clearAccount") { () -> [String: Any]? in
      let connection = WatchCaptureConnection.shared
      let previous = try connection.store.clear()
      connection.publish()
      return previous?.dictionary
    }
  }
}
