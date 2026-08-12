import * as React from 'react';
import { Host, Button, Image } from '@expo/ui/swift-ui';
import { buttonStyle, frame, glassEffect } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ATTENTION_YELLOW } from '@/lib/theme';

// Square frame + a circle-shaped glassEffect draws a true round button (matching
// the round UserMenu avatar). `buttonStyle('glass')` alone hugs the icon and stays
// a capsule, so we use plain + glassEffect instead — the same recipe as the
// GlobalTaskSheet back/close buttons. 36pt to match the avatar (bumped to size-9).
const SIZE = 36;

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
}) {
  const { colorScheme } = useColorScheme();
  return (
    <Host matchContents colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}>
      <Button
        onPress={onPress}
        modifiers={[
          buttonStyle('plain'),
          frame({ width: SIZE, height: SIZE }),
          glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
        ]}>
        {/* No color unless there's something to say — the symbol then inherits the adaptive
            label color (dark in light mode, light in dark mode), like the TaskSheet circle
            buttons. Template SF Symbols tint at render time, so this needs no second asset. */}
        <Image
          systemName={systemImage}
          size={17}
          color={attention ? ATTENTION_YELLOW : undefined}
        />
      </Button>
    </Host>
  );
}
