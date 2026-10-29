import ActivityKit
import Foundation

public struct CodingActivityAttributes: ActivityAttributes {
  public struct Session: Codable, Hashable, Identifiable {
    public let id: String
    public let repoId: String
    public let workerId: String?
    public let title: String
    public let phase: String
    public let startedAt: Int
    public let updatedAt: Int
    public var label: String {
      switch phase {
      case "reading": return "Reading files"
      case "editing": return "Editing files"
      case "command": return "Running a command"
      case "needs_input": return "Needs your input"
      case "reply_ready": return "Reply ready"
      case "failed": return "Needs checking"
      case "stopped": return "Stopped"
      default: return "Working"
      }
    }
  }
  public struct ContentState: Codable, Hashable {
    public let sessions: [Session]
    public let total: Int
    public let running: Int
    public let attention: Int
    public let connected: Bool
    public let updatedAt: Int
  }
  public let credentialId: String
  public let accountId: String
  public let computerId: String
  public let scheme: String

  public func url(for session: Session?) -> URL? {
    var components = URLComponents()
    components.scheme = scheme; components.host = "coding-activity"
    components.queryItems = [URLQueryItem(name: "account", value: accountId), URLQueryItem(name: "computer", value: computerId)]
    if let session {
      components.queryItems?.append(contentsOf: [URLQueryItem(name: "repo", value: session.repoId),
        URLQueryItem(name: "worker", value: session.workerId ?? "main")])
    }
    return components.url
  }
}
