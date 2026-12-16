# iPhone Code text selection prototype

Set `EXPO_PUBLIC_CODE_TEXT_SELECTION=1` in a development bundle with the prototype native view compiled in. The switch applies only to iPhone Code conversation text. A paragraph, heading, code block, list item, quote paragraph, or table cell is one selection area. The message actions menu provides the whole-message actions. The composer stays visible while scrolling in the prototype.

The fixture tests the production `CodeSelectableTextBody` inside a synthetic SwiftUI transcript. It exercises UIKit and SwiftUI selection without starting Lucidity, pairing a computer, or sending a message. It uses a mock link handler and a local draft. The JSX and room tests cover the rendering boundary and existing canonical reply contract separately.

Generate the project from the repo root on a Mac with the `xcodeproj` Ruby gem. The generator copies the native source and tests into its output so that the directory can be transferred to a simulator host.

```sh
ruby apps/mobile/scripts/code-selection-preview/create-project.rb /tmp/CodeSelectionPreview
cd /tmp/CodeSelectionPreview
xcodebuild test -project CodeSelectionPreview.xcodeproj -scheme CodeSelectionPreview \
  -destination "platform=iOS Simulator,id=SIMULATOR_UDID" -parallel-testing-enabled NO \
  -derivedDataPath Derived -resultBundlePath Results.xcresult CODE_SIGNING_ALLOWED=NO
xcrun xcresulttool export attachments --path Results.xcresult --output-path Captures
```
