import SwiftUI
import UIKit

@available(iOS 18.0, *)
@main struct KeyboardProbeApp: App {
  var body: some Scene { WindowGroup { Probe() } }
}
@available(iOS 18.0, *)
struct Probe: View {
  @State private var text = ""
  @State private var selection: TextSelection?
  @State private var submits = 0
  @State private var steers = 0
  @FocusState private var focused: Bool
  var body: some View {
    VStack {
      Text("Composer keyboard probe")
      TextField("Type here", text: $text, selection: $selection, axis: .vertical)
        .lineLimit(2...6)
        .focused($focused)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .modifier(ComposerKeyboardModifier(onSubmit: { submits += 1; save() }, onSteer: { steers += 1; save() }))
        .padding(20)
        .accessibilityIdentifier("probe-field")
      Text("Submits: \(submits)").accessibilityIdentifier("submit-count")
      Text(text.debugDescription).accessibilityIdentifier("draft-value")
    }
    .padding()
    .task { focused = true; save() }
    .onChange(of: text) { _, _ in save() }
  }
  func save() {
    let result: [String: Any] = ["text": text, "submits": submits, "steers": steers]
    let data = try! JSONSerialization.data(withJSONObject: result)
    let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("result.json")
    try! data.write(to: url)
  }
}
