import SwiftUI
import UIKit

struct ComposerShellPrefix: UIViewRepresentable {
  func makeUIView(context: Context) -> ShellPrefixView { ShellPrefixView() }
  func updateUIView(_ view: ShellPrefixView, context: Context) { view.refresh() }
}

/// SwiftUI owns the text binding and editing. Style its text storage in place so
/// paste, selection, undo, and marked text still use the original string.
final class ShellPrefixView: UIView {
  private static let marker = NSAttributedString.Key("LucidityShellPrefix")
  private weak var observedStorage: NSTextStorage?
  private var scheduled = false
  private var styling = false

  override func didMoveToWindow() {
    super.didMoveToWindow()
    NotificationCenter.default.removeObserver(self)
    observedStorage = nil
    guard window != nil else { return }
    for event in [UITextView.textDidBeginEditingNotification, UITextView.textDidChangeNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(textChanged(_:)), name: event, object: nil)
    }
    refresh()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    refresh()
  }

  @objc private func textChanged(_ notification: Notification) {
    guard !styling, let field = notification.object as? UITextView, overlaps(field) else { return }
    refresh()
  }

  @objc private func storageChanged(_ notification: Notification) {
    // SwiftUI may apply its text attributes after the UIKit text-change notification.
    if !styling { refresh() }
  }

  func refresh() {
    guard !scheduled, window != nil else { return }
    scheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      scheduled = false
      var container = superview
      while let view = container, view !== window {
        if let field = field(in: view) {
          observe(field.textStorage)
          style(field)
          return
        }
        container = view.superview
      }
    }
  }

  private func observe(_ storage: NSTextStorage) {
    guard observedStorage !== storage else { return }
    if let observedStorage {
      NotificationCenter.default.removeObserver(self, name: NSTextStorage.didProcessEditingNotification, object: observedStorage)
    }
    observedStorage = storage
    NotificationCenter.default.addObserver(self, selector: #selector(storageChanged(_:)), name: NSTextStorage.didProcessEditingNotification, object: storage)
  }

  private func field(in view: UIView) -> UITextView? {
    if let field = view as? UITextView, overlaps(field) { return field }
    guard view === superview || overlaps(view) else { return nil }
    for subview in view.subviews where subview !== self && !subview.isHidden {
      if let field = field(in: subview) { return field }
    }
    return nil
  }

  private func overlaps(_ view: UIView) -> Bool {
    guard let window, view.window === window, !bounds.isEmpty else { return false }
    let area = convert(bounds, to: window)
    let field = view.convert(view.bounds, to: window)
    return field.contains(CGPoint(x: area.midX, y: area.midY))
  }

  private func style(_ field: UITextView) {
    guard field.markedTextRange == nil else { return }
    let storage = field.textStorage
    let text = storage.string as NSString
    let first = text.rangeOfCharacter(from: CharacterSet.whitespacesAndNewlines.inverted)
    let prefix = first.location != NSNotFound && text.substring(with: first) == "!" ? first : nil
    let next = prefix.map(NSMaxRange) ?? text.length
    let space = CGFloat(next == text.length || text.rangeOfCharacter(
      from: .whitespacesAndNewlines, range: NSRange(location: next, length: min(1, text.length - next))
    ).location == NSNotFound ? 4 : 0)
    var marked: [NSRange] = []
    storage.enumerateAttribute(Self.marker, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
      if value != nil { marked.append(range) }
    }
    if field.typingAttributes[Self.marker] != nil {
      var attributes = field.typingAttributes
      attributes.removeValue(forKey: Self.marker)
      attributes.removeValue(forKey: .foregroundColor)
      attributes.removeValue(forKey: .kern)
      field.typingAttributes = attributes
    }
    if let prefix, marked == [prefix],
       (storage.attribute(.foregroundColor, at: prefix.location, effectiveRange: nil) as? UIColor)?.isEqual(UIColor.systemPink) == true,
       (storage.attribute(.kern, at: prefix.location, effectiveRange: nil) as? NSNumber)?.doubleValue == Double(space) { return }
    guard !marked.isEmpty || prefix != nil else { return }

    styling = true
    defer { styling = false }
    storage.beginEditing()
    for range in marked {
      storage.removeAttribute(Self.marker, range: range)
      storage.removeAttribute(.foregroundColor, range: range)
      storage.removeAttribute(.kern, range: range)
    }
    if let prefix {
      storage.addAttributes([Self.marker: true, .foregroundColor: UIColor.systemPink, .kern: space], range: prefix)
    }
    storage.endEditing()
  }
}
