import ExpoModulesCore
import ExpoUI

public class ComposerKeyboardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ComposerKeyboard")

    OnCreate {
      ViewModifierRegistry.register("lucidityComposerKeyboard") { _, _, eventDispatcher in
        ComposerKeyboardModifier(
          onSubmit: { eventDispatcher(["lucidityComposerKeyboard": ["action": "submit"]]) },
          onSteer: { eventDispatcher(["lucidityComposerKeyboard": ["action": "steer"]]) },
          onKeepFocus: { eventDispatcher(["lucidityComposerKeyboard": ["action": "keepFocus"]]) }
        )
      }
    }
    OnDestroy {
      ViewModifierRegistry.unregister("lucidityComposerKeyboard")
    }
  }
}
