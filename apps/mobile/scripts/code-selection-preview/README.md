# iPhone Code text selection fixture

Lucidity Code enables direct selection on iPhone when the installed native build advertises the selectable text view. Older native hosts keep the regular transcript renderer and long-press actions. Dragging a selection can span adjacent paragraphs. Headings, code blocks, list items, quote cards, and table cells use separate selection areas. Long-press just below a message for whole-message actions. In the app, a drag or coast hides the text composer with the queue and controls. They return when scrolling settles without opening the keyboard. Choosing Reply focuses the draft. Voice mode has a Close voice mode button.

The fixture tests the production `CodeSelectableTextBody` inside a synthetic SwiftUI transcript. It exercises UIKit and SwiftUI selection without starting Lucidity, pairing a computer, or sending a message. It uses a mock link handler and a local draft. The JSX and room tests cover the rendering boundary and existing canonical reply contract separately.

The task-link test uses the production `CodeTaskLinkModifier` around the transcript. It taps a selectable comment link, dismisses a stand-in sheet, checks the draft and scroll position, then taps a SwiftUI task link. The mobile JavaScript tests cover the authenticated request boundary, sheet store and comment targeting separately.

Generate the project from the repo root on a Mac with the `xcodeproj` Ruby gem. The generator copies the native source and tests into its output so that the directory can be transferred to a simulator host.

```sh
ruby apps/mobile/scripts/code-selection-preview/create-project.rb /tmp/CodeSelectionPreview
cd /tmp/CodeSelectionPreview
xcodebuild test -project CodeSelectionPreview.xcodeproj -scheme CodeSelectionPreview \
  -destination "platform=iOS Simulator,id=SIMULATOR_UDID" -parallel-testing-enabled NO \
  -derivedDataPath Derived -resultBundlePath Results.xcresult CODE_SIGNING_ALLOWED=NO
xcrun xcresulttool export attachments --path Results.xcresult --output-path Captures
```
