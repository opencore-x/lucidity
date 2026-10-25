import SwiftUI
import UIKit

/// Handle Shift+Return before SwiftUI's onSubmit, which does not report modifier keys.
private final class ComposerKeyboardState { var insertingNewline = false }

struct ComposerKeyboardModifier: ViewModifier {
  var onSubmit: () -> Void = {}
  var onSteer: () -> Void = {}
  @State private var state = ComposerKeyboardState()
  func body(content: Content) -> some View {
    content.onKeyPress(.return, phases: [.down, .repeat]) { press in
      let newline = press.modifiers.contains(.shift) &&
        press.modifiers.intersection([.command, .control, .option]).isEmpty
      let steer = press.modifiers.contains(.command) &&
        press.modifiers.intersection([.shift, .control, .option]).isEmpty
      guard newline || steer else { return .ignored }
      state.insertingNewline = true
      let inserted = ComposerNewlineRequest.insert(newline: newline)
      if steer && inserted && press.phase == .down { onSteer() }
      DispatchQueue.main.async { state.insertingNewline = false }
      return inserted ? .handled : .ignored
    }
    .onSubmit {
      if !state.insertingNewline { onSubmit() }
    }
  }
}

/// Route through the first responder, so editing uses the live native selection, not a stale
/// JavaScript copy. UITextInput replacement also handles selected text and Unicode offsets.
final class ComposerNewlineRequest: NSObject {
  var inserted = false
  var newline = true

  @MainActor static func insert(newline: Bool) -> Bool {
    let request = ComposerNewlineRequest()
    request.newline = newline
    UIApplication.shared.sendAction(
      #selector(UIResponder.lucidityInsertComposerNewline(_:)), to: nil, from: request, for: nil
    )
    return request.inserted
  }
}

extension UIResponder {
  @objc fileprivate func lucidityInsertComposerNewline(_ request: ComposerNewlineRequest) {
    guard let input = self as? UITextInput,
      input.markedTextRange == nil,
      let selection = input.selectedTextRange
    else { return }
    if request.newline { input.replace(selection, withText: "\n") }
    request.inserted = true
    // SwiftUI may resign its editor after processing Return even when the key was handled.
    DispatchQueue.main.async { self.becomeFirstResponder() }
  }
}
