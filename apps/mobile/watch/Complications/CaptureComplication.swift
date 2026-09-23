import SwiftUI
import WidgetKit

private struct CaptureEntry: TimelineEntry {
  let date: Date
}

private struct CaptureProvider: TimelineProvider {
  func placeholder(in context: Context) -> CaptureEntry { CaptureEntry(date: .now) }
  func getSnapshot(in context: Context, completion: @escaping (CaptureEntry) -> Void) {
    completion(CaptureEntry(date: .now))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<CaptureEntry>) -> Void) {
    // A launcher has no changing data and needs no background refreshes.
    completion(Timeline(entries: [CaptureEntry(date: .now)], policy: .never))
  }
}

private struct CaptureComplicationView: View {
  @Environment(\.widgetFamily) private var family

  var body: some View {
    Group {
      switch family {
      case .accessoryInline:
        Label("Lucidity", systemImage: "mic.fill")
      case .accessoryRectangular:
        HStack(spacing: 8) {
          Image(systemName: "mic.fill").font(.title2).widgetAccentable()
          VStack(alignment: .leading, spacing: 2) {
            Text("Lucidity").font(.headline)
            Text("Record a thought").font(.caption)
          }
        }
      case .accessoryCorner:
        Image(systemName: "mic.fill")
          .font(.title2)
          .widgetAccentable()
          .widgetLabel { Text("Lucidity") }
      default:
        ZStack {
          AccessoryWidgetBackground()
          Image(systemName: "mic.fill").font(.title2).widgetAccentable()
        }
      }
    }
    .containerBackground(for: .widget) { Color.clear }
    .widgetURL(URL(string: "lucidity-watch://record"))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Lucidity, open voice recorder")
  }
}

@main struct CaptureComplication: Widget {
  let kind = "LucidityVoiceCapture"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CaptureProvider()) { _ in
      CaptureComplicationView()
    }
    .configurationDisplayName("Lucidity")
    .description("Open Lucidity to record a task or ask Lucid.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
  }
}
