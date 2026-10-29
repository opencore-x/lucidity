import ActivityKit
import SwiftUI
import WidgetKit

@main struct CodingActivityWidgets: WidgetBundle {
  var body: some Widget { CodingActivityWidget() }
}
struct CodingActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CodingActivityAttributes.self) { context in
      CodingActivityCard(attributes: context.attributes, state: context.state, stale: context.isStale)
        .activityBackgroundTint(Color(.secondarySystemBackground))
        .widgetURL(context.attributes.url(for: context.state.sessions.first))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Label("Lucidity", systemImage: "terminal").font(.caption) }
        DynamicIslandExpandedRegion(.trailing) { Text(context.isStale ? "Paused" : "\(context.state.running) active").font(.caption) }
        DynamicIslandExpandedRegion(.bottom) {
          if let first = context.state.sessions.first {
            VStack(alignment: .leading) {
              Text(first.title).font(.headline).lineLimit(1)
              Text(context.isStale || !context.state.connected ? "Updates paused" : first.label).font(.caption)
            }.frame(maxWidth: .infinity, alignment: .leading).privacySensitive()
          }
        }
      } compactLeading: {
        Image(systemName: context.state.attention > 0 ? "questionmark.circle" : "terminal")
      } compactTrailing: {
        Text(context.isStale || !context.state.connected ? "–" : "\(context.state.running)")
      } minimal: {
        Image(systemName: context.state.attention > 0 ? "questionmark.circle" : "terminal")
      }.widgetURL(context.attributes.url(for: context.state.sessions.first))
    }
  }
}
