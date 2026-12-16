import SwiftUI

@main
struct SelectionPreview: App {
  @State private var draft = "Keep this draft"
  @State private var quote = ""
  @State private var openedLink = ""

  var body: some Scene {
    WindowGroup {
      VStack(spacing: 0) {
        HStack {
          Text("Code").font(.headline)
          Spacer()
          Text("Main").foregroundStyle(.secondary)
        }
        .padding()
        Divider()
        ScrollView {
          VStack(alignment: .leading, spacing: 18) {
            VStack(spacing: 0) {
              CodeSelectableTextBody(
                content: "The build **retries once** after the connection returns. Review the `status` command before making another change.\n\nThe second paragraph has more details.",
                markdown: true, identifier: "assistant-text"
              ) { quote = $0 }
              Rectangle().fill(.clear)
                .frame(maxWidth: .infinity)
                .frame(height: 12)
                .contentShape(Rectangle())
                .contextMenu { Button("Reply to message") { quote = "Whole message" } }
                .accessibilityLabel("Message actions")
                .accessibilityIdentifier("message-actions")
            }
            CodeSelectableTextBody(
              content: "Read the [fixture documentation](https://example.test/selection) for the details.",
              markdown: true, identifier: "linked-text"
            ) { quote = $0 }
            .environment(\.openURL, OpenURLAction { _ in
              openedLink = "Fixture link opened"
              return .handled
            })
            if !openedLink.isEmpty { Text(openedLink) }
            CodeSelectableTextBody(
              content: "git status --short\ngit diff --check", monospaced: true, fontSize: 14,
              identifier: "code-text"
            ) { quote = $0 }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.tertiary, in: RoundedRectangle(cornerRadius: 8))
            ForEach(0..<8) { index in
              Text("Earlier fixture message \(index + 1)").padding(.vertical, 14)
            }
            Text("End of fixture")
          }
          .padding(20)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("transcript")
        .scrollDismissesKeyboard(.interactively)
        Divider()
        VStack(alignment: .leading, spacing: 8) {
          if !quote.isEmpty {
            Label(quote, systemImage: "arrowshape.turn.up.left")
              .accessibilityIdentifier("selected-quote")
          }
          TextField("Message", text: $draft)
            .accessibilityIdentifier("draft")
        }
        .padding()
      }
      .preferredColorScheme(.light)
    }
  }
}
