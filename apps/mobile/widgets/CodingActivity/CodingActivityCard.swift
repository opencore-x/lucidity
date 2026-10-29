import SwiftUI

struct CodingActivityCard: View {
  let attributes: CodingActivityAttributes
  let state: CodingActivityAttributes.ContentState
  let stale: Bool
  @Environment(\.dynamicTypeSize) private var textSize
  private var rows: [CodingActivityAttributes.Session] { Array(state.sessions.prefix(textSize >= .xxLarge ? 1 : 2)) }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Label("Lucidity", systemImage: "terminal").font(.subheadline.weight(.semibold))
        Spacer()
        Text(stale || !state.connected ? "Updates paused" : "\(state.running) active")
          .font(.caption).foregroundStyle(.secondary)
      }
      ForEach(rows) { session in
        Link(destination: attributes.url(for: session)!) {
          HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
              Text(session.title).font(.subheadline.weight(.medium)).lineLimit(1)
              Text(session.repoId).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(session.label).font(.caption).foregroundStyle(session.phase == "needs_input" ? .orange : .secondary).lineLimit(1)
          }.privacySensitive()
        }.tint(.primary)
      }
      if state.total > rows.count {
        Text("+\(state.total - rows.count) more sessions").font(.caption).foregroundStyle(.secondary)
      }
    }.padding(.horizontal, 16).padding(.vertical, 12)
  }
}
