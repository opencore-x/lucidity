import ExpoModulesCore

public class QuickCaptureModule: Module {
  public func definition() -> ModuleDefinition {
    Name("QuickCapture")

    Function("prepareAccount") { (userId: String, sessionId: String, apiURL: String) -> [String: Any] in
      let configured = Bundle.main.object(forInfoDictionaryKey: "QuickCaptureAPIURL") as? String
      guard configured == apiURL, !userId.isEmpty, !sessionId.isEmpty else { throw QuickCaptureError.storage }
      return try QuickCaptureStore.shared.prepare(userId: userId, sessionId: sessionId, apiURL: apiURL).dictionary
    }
    Function("activateCredential") { (id: String, expiresAt: Double) -> Bool in
      try QuickCaptureStore.shared.activate(id: id, expiresAt: expiresAt)
    }
    Function("clearAccount") { () -> [String: Any]? in
      try QuickCaptureStore.shared.clear()?.dictionary
    }
  }
}
