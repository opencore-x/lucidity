import SwiftUI

/// Both SwiftUI markdown and CodeSelectableTextBody use the transcript's openURL.
struct CodeTaskLinkModifier: ViewModifier {
  let pattern: String
  let open: (String) -> Void

  func body(content: Content) -> some View {
    content.environment(\.openURL, OpenURLAction { url in
      let value = url.absoluteString
      guard !pattern.isEmpty,
            value.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
      else { return .systemAction }
      open(value)
      return .handled
    })
  }
}
