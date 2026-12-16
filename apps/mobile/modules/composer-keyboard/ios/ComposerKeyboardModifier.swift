import SwiftUI
import UIKit

/// Handle Shift+Return before SwiftUI's onSubmit, which does not report modifier keys.
private final class ComposerKeyboardState { var insertingNewline = false }

struct ComposerKeyboardModifier: ViewModifier {
  var onSubmit: () -> Void = {}
  var onSteer: () -> Void = {}
  var onKeepFocus: () -> Void = {}
  var shellPrefix = false
  @State private var state = ComposerKeyboardState()
  func body(content: Content) -> some View {
    content.background {
      if shellPrefix { ComposerShellPrefix().allowsHitTesting(false).accessibilityHidden(true) }
    }
    .onKeyPress(phases: [.down, .repeat, .up]) { press in
      // Hardware keyboards may report Return, line feed, or keypad Enter.
      guard ["\r", "\n", "\u{3}"].contains(String(press.key.character)) else { return .ignored }
      if press.phase == .up {
        DispatchQueue.main.async { state.insertingNewline = false }
        return .ignored
      }
      let newline = press.modifiers.contains(.shift) &&
        press.modifiers.intersection([.command, .control, .option]).isEmpty
      let steer = press.modifiers.contains(.command) &&
        press.modifiers.intersection([.shift, .control, .option]).isEmpty
      guard newline || steer else {
        state.insertingNewline = false
        return .ignored
      }
      state.insertingNewline = true
      let inserted = ComposerNewlineRequest.insert(newline: newline)
      if steer && inserted && press.phase == .down { onSteer() }
      if !inserted { state.insertingNewline = false }
      else { onKeepFocus() }
      return inserted ? .handled : .ignored
    }
    .onSubmit {
      if state.insertingNewline { onKeepFocus() }
      else if !shellPrefix || !ComposerNewlineRequest.hasMarkedText() { onSubmit() }
    }
  }
}

/// Route through the first responder, so editing uses the live native selection, not a stale
/// JavaScript copy. UITextInput replacement also handles selected text and Unicode offsets.
final class ComposerNewlineRequest: NSObject {
  var inserted = false
  var newline = true
  var marked = false

  @MainActor static func insert(newline: Bool) -> Bool {
    let request = ComposerNewlineRequest()
    request.newline = newline
    UIApplication.shared.sendAction(
      #selector(UIResponder.lucidityInsertComposerNewline(_:)), to: nil, from: request, for: nil
    )
    return request.inserted
  }

  @MainActor static func hasMarkedText() -> Bool {
    let request = ComposerNewlineRequest()
    request.newline = false
    UIApplication.shared.sendAction(
      #selector(UIResponder.lucidityInsertComposerNewline(_:)), to: nil, from: request, for: nil
    )
    return request.marked
  }
}

extension UIResponder {
  @objc fileprivate func lucidityInsertComposerNewline(_ request: ComposerNewlineRequest) {
    guard let input = self as? UITextInput else { return }
    request.marked = input.markedTextRange != nil
    guard !request.marked, let selection = input.selectedTextRange else { return }
    if request.newline {
      input.replace(selection, withText: "\n")
      // UITextInput replacement is a programmatic edit. Explicitly notify the owning binding:
      // otherwise a controlled SwiftUI/Expo field can redraw its old value over the newline.
      if let textView = self as? UITextView {
        textView.delegate?.textViewDidChange?(textView)
      } else if let textField = self as? UITextField {
        textField.sendActions(for: .editingChanged)
      }
    }
    request.inserted = true
    // The owner restores its SwiftUI focus binding after Return settles. Calling UIKit's
    // becomeFirstResponder here races Expo's FocusState and loses focus on physical iPads.
  }
}
