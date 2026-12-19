import { requireOptionalNativeModule } from 'expo';
import { createModifierWithEventListener, onSubmit as legacySubmit, type ModifierConfig } from '@expo/ui/swift-ui/modifiers';

// Older dev clients remain usable until they have the native keyboard extension.
const native = requireOptionalNativeModule('ComposerKeyboard');

export function composerKeyboard(onSubmit: () => void, onSteer: () => void, onKeepFocus: () => void, shellPrefix = false): ModifierConfig {
  return native
    ? createModifierWithEventListener('lucidityComposerKeyboard', ({ action }) => {
        if (action === 'steer') onSteer();
        else if (action === 'submit') onSubmit();
        else if (action === 'keepFocus') onKeepFocus();
      }, { shellPrefix })
    : legacySubmit(onSubmit);
}

export function codeTaskLinks(pattern: string, open: ((url: string) => boolean) | null): ModifierConfig {
  return createModifierWithEventListener('lucidityCodeTaskLinks', ({ url }) => open?.(url), {
    pattern: open ? pattern : '',
  });
}
