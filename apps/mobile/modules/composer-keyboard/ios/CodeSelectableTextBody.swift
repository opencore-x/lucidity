import SwiftUI
import UIKit

/// A self-sizing, read-only text view. The enclosing SwiftUI transcript owns scrolling.
struct CodeSelectableTextBody: UIViewRepresentable {
  let content: String
  var markdown = false
  var monospaced = false
  var bold = false
  var fontSize: CGFloat = 16
  var fontNames: [String: String] = [:]
  var fitUserMessageWidth = false
  var color: UIColor = .label
  var alignment: NSTextAlignment = .natural
  var identifier: String?
  var onReply: ((String) -> Void)?
  @Environment(\.openURL) private var openURL
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.delegate = context.coordinator
    view.isEditable = false
    view.isSelectable = true
    view.isScrollEnabled = false
    view.backgroundColor = .clear
    view.textContainerInset = .zero
    view.textContainer.lineFragmentPadding = 0
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    context.coordinator.onReply = onReply
    context.coordinator.openLink = { openURL($0) }
    view.accessibilityIdentifier = identifier
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(dynamicTypeSize))
    let attributed = styledText(for: traits)
    if view.attributedText != attributed {
      view.attributedText = attributed
      view.invalidateIntrinsicContentSize()
    }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    var width = proposal.width ?? .infinity
    if fitUserMessageWidth, let text = uiView.attributedText {
      // Measure the actual attributed text, including resolved fallback and scaled fonts.
      let unconstrained = CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
      let idealWidth = text.boundingRect(with: unconstrained, options: .usesLineFragmentOrigin, context: nil).width
      width = min(width, max(1, ceil(idealWidth)))
    }
    guard width.isFinite, width > 0 else { return nil }
    let fit = uiView.sizeThatFits(CGSize(width: width, height: CGFloat.greatestFiniteMagnitude))
    return CGSize(width: min(width, ceil(fit.width)), height: ceil(fit.height))
  }

  private func styledText(for traits: UITraitCollection) -> NSAttributedString {
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = alignment
    let size = UIFontMetrics(forTextStyle: .body).scaledValue(for: fontSize, compatibleWith: traits)
    func attributes(_ intent: InlinePresentationIntent = []) -> [NSAttributedString.Key: Any] {
      let (face, weight): (String, UIFont.Weight) = intent.contains(.stronglyEmphasized)
        ? ("bold", .bold) : bold ? ("semibold", .semibold) : ("regular", .regular)
      var values: [NSAttributedString.Key: Any] = [
        .font: resolvedFont(face: face, weight: weight, size: size,
                            italic: intent.contains(.emphasized), mono: monospaced || intent.contains(.code)),
        .foregroundColor: color,
        .paragraphStyle: paragraph,
      ]
      if intent.contains(.strikethrough) { values[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      return values
    }
    guard markdown,
          let parsed = try? AttributedString(markdown: content, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
    else { return NSAttributedString(string: content, attributes: attributes()) }
    let result = NSMutableAttributedString()
    for run in parsed.runs {
      var values = attributes(run.inlinePresentationIntent ?? [])
      if let link = run.link { values[.link] = link }
      result.append(NSAttributedString(string: String(parsed[run.range].characters), attributes: values))
    }
    return result
  }

  private func resolvedFont(face: String, weight: UIFont.Weight, size: CGFloat, italic: Bool, mono: Bool) -> UIFont {
    let key = italic ? face + "Italic" : face
    if !mono, let name = fontNames[key], let font = UIFont(name: name, size: size) { return font }
    let system = mono ? UIFont.monospacedSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
    guard italic, let descriptor = system.fontDescriptor.withSymbolicTraits(system.fontDescriptor.symbolicTraits.union(.traitItalic)) else {
      return system
    }
    return UIFont(descriptor: descriptor, size: size)
  }

  final class Coordinator: NSObject, UITextViewDelegate {
    var onReply: ((String) -> Void)?
    var openLink: ((URL) -> Void)?

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
      guard case .link(let url) = textItem.content, let openLink else { return defaultAction }
      return UIAction(title: defaultAction.title, image: defaultAction.image) { _ in openLink(url) }
    }

    func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
      selectionMenu(textView, ranges: [range], suggested: suggestedActions)
    }

    @available(iOS 26.0, *)
    func textView(_ textView: UITextView, editMenuForTextInRanges ranges: [NSValue], suggestedActions: [UIMenuElement]) -> UIMenu? {
      selectionMenu(textView, ranges: ranges.map(\.rangeValue), suggested: suggestedActions)
    }

    private func selectionMenu(_ textView: UITextView, ranges: [NSRange], suggested: [UIMenuElement]) -> UIMenu? {
      guard let onReply, let text = textView.text as NSString? else { return nil }
      let selection = ranges.compactMap { range in
        range.location != NSNotFound && range.length > 0 && NSMaxRange(range) <= text.length
          ? text.substring(with: range) : nil
      }.joined(separator: "\n")
      guard !selection.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
      let reply = UIAction(title: "Reply", image: UIImage(systemName: "arrowshape.turn.up.left")) { [weak textView] _ in
        textView?.resignFirstResponder()
        onReply(selection)
      }
      return UIMenu(children: [reply] + suggested)
    }
  }
}
