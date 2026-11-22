import * as React from 'react';
import { Host, Button, Image, ProgressView } from '@expo/ui/swift-ui';
// The system font on purpose, NOT `@/lib/ui/modifiers`' `font` — that one bakes DM Sans into
// every call, which sends an SF Symbol down `Font.custom` and loses the symbol weight entirely.
// A symbol takes its stroke from `.system(size:weight:)`, so it needs the unwrapped modifier.
import {
  font as systemFont,
  accessibilityLabel as labelModifier,
} from '@expo/ui/swift-ui/modifiers';
import { buttonStyle, disabled as disabledModifier, frame, glassEffect } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ATTENTION_YELLOW } from '@/lib/theme';

// Square frame + a circle-shaped glassEffect draws a true round button (matching
// the round UserMenu avatar). `buttonStyle('glass')` alone hugs the icon and stays
// a capsule, so we use plain + glassEffect instead — the same recipe as the
// GlobalTaskSheet back/close buttons. 36pt to match the avatar (bumped to size-9).
const SIZE = 36;
// 17pt at `regular` is what a symbol gets by default, and inside a 36pt glass disc it reads as
// a thin outline rather than a control. Semibold is the same glyph with enough stroke to hold
// the disc. Set through the font rather than the `size` prop because the two don't compose —
// `size` is ignored the moment a font modifier is present.
const ICON = systemFont({ size: 17, weight: 'semibold' });

/**
 * A native @expo/ui liquid-glass icon button for the nav header — the `+` create
 * action, the project-edit pencil, etc. Rendered in its own match-contents Host so
 * it drops straight into a React Navigation `headerRight`. Pair it with the (RN)
 * UserMenu avatar, which iOS 26 glasses to match.
 */
export function HeaderGlassButton({
  systemImage,
  onPress,
  attention = false,
  accessibilityLabel,
  disabled = false,
  loading = false,
}: {
  systemImage: React.ComponentProps<typeof Image>['systemName'];
  onPress: () => void;
  /**
   * Something finished and is waiting on you — turns the glyph yellow, the same way the Code
   * tab's session fab does when a background reply is ready. The symbol carrying the state
   * beats a dot pinned to its corner: it's one object rather than two, it survives the button
   * being any size, and yellow already means this elsewhere in the app.
   */
  attention?: boolean;
  accessibilityLabel?: string;
  disabled?: boolean;
  loading?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  return (
    <Host matchContents colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}>
      <Button
        onPress={onPress}
        modifiers={[
          disabledModifier(disabled || loading),
          ...(accessibilityLabel ? [labelModifier(accessibilityLabel)] : []),
          buttonStyle('plain'),
          frame({ width: SIZE, height: SIZE }),
          glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
        ]}>
        {/* No color unless there's something to say — the symbol then inherits the adaptive
            label color (dark in light mode, light in dark mode), like the TaskSheet circle
            buttons. Template SF Symbols tint at render time, so this needs no second asset. */}
        {loading ? <ProgressView /> : <Image
          systemName={systemImage}
          color={attention ? ATTENTION_YELLOW : undefined}
          modifiers={[ICON]}
        />}
      </Button>
    </Host>
  );
}
