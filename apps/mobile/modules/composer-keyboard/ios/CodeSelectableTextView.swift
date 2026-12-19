import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

final class CodeSelectableTextProps: UIBaseViewProps {
  @Field var text = ""
  @Field var markdown = false
  @Field var monospaced = false
  @Field var bold = false
  @Field var fontSize: Double = 16
  @Field var fontNames: [String: String] = [:]
  @Field var fitUserMessageWidth = false
  @Field var color: UIColor?
  @Field var alignment = "leading"
  @Field var allowsReply = false
  var onSelectionReply = EventDispatcher()
}

struct CodeSelectableTextView: ExpoSwiftUI.View {
  @ObservedObject var props: CodeSelectableTextProps

  init(props: CodeSelectableTextProps) { self.props = props }

  var body: some View {
    CodeSelectableTextBody(
      content: props.text,
      markdown: props.markdown,
      monospaced: props.monospaced,
      bold: props.bold,
      fontSize: CGFloat(props.fontSize),
      fontNames: props.fontNames,
      fitUserMessageWidth: props.fitUserMessageWidth,
      color: props.color ?? .label,
      alignment: props.alignment == "right" ? .right : props.alignment == "center" ? .center : .natural,
      onReply: props.allowsReply ? { props.onSelectionReply(["text": $0]) } : nil
    )
    .frame(maxWidth: props.fitUserMessageWidth ? nil : .infinity, alignment: .leading)
  }
}
