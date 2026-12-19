import ExpoModulesCore
import ExpoUI

public class ComposerKeyboardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ComposerKeyboard")
    Property("supportsCodeTextSelection") { true }
    Property("supportsCodeTextSelectionTypography") { true }
    ExpoUIView(CodeSelectableTextView.self)

    OnCreate {
      ViewModifierRegistry.register("lucidityCodeTaskLinks") { props, _, eventDispatcher in
        CodeTaskLinkModifier(pattern: props["pattern"] as? String ?? "") { url in
          eventDispatcher(["lucidityCodeTaskLinks": ["url": url]])
        }
      }
      ViewModifierRegistry.register("lucidityComposerKeyboard") { props, _, eventDispatcher in
        ComposerKeyboardModifier(
          onSubmit: { eventDispatcher(["lucidityComposerKeyboard": ["action": "submit"]]) },
          onSteer: { eventDispatcher(["lucidityComposerKeyboard": ["action": "steer"]]) },
          onKeepFocus: { eventDispatcher(["lucidityComposerKeyboard": ["action": "keepFocus"]]) },
          shellPrefix: props["shellPrefix"] as? Bool ?? false
        )
      }
    }
    OnDestroy {
      ViewModifierRegistry.unregister("lucidityCodeTaskLinks")
      ViewModifierRegistry.unregister("lucidityComposerKeyboard")
    }
  }
}
