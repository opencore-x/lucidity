import * as React from 'react';
import {
  View,
  ScrollView,
  Text,
  StyleSheet,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { Stack } from 'expo-router';
import { UserMenu } from '@/components/user-menu';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Deck, preferredDeckHeight } from '@/components/native/deck/Deck';
import { useVisibleDeckPages } from '@/components/native/deck/registry';
import { JumpRow, JUMP_ROW_HEIGHT } from '@/components/native/deck/JumpRow';
import { useAttentionFetch } from '@/hooks/useAttention';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { NATIVE_FONTS } from '@/lib/fonts';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';

/** Side margin for the Deck and the squircle row. */
const H_INSET = 16;
/** Vertical gap between the Deck, the heading and the shortcut row. */
const CONTENT_GAP = 18;
/** Compact (title-less) nav bar. */
const NAV_BAR_HEIGHT = 44;
/** "Jump in" line plus its top margin. Tracks the `heading` style below — if the font size moves,
 *  this has to move with it or the Deck gets sized against a heading that isn't there. */
const HEADING_BLOCK = 26;
/** Below this the Deck stops shrinking and the page is allowed to scroll instead — a card has to
 *  stay legible on a small device more than the row has to stay above the fold. */
const MIN_DECK_HEIGHT = 320;

/**
 * Dashboard — the app's landing screen (#320).
 *
 * The shape is: one big 4:3 Deck you swipe through, then a row of squircle shortcuts. Opening
 * the app used to drop you on a list of project folders, which told you nothing; the Deck exists
 * so the thing that actually knows what matters — Lucid — has somewhere to say it on the device
 * you actually open.
 *
 * Plain RN `ScrollView` with per-section `Host`s rather than one big native tree: the Deck is a
 * paged SwiftUI `TabView` and the shortcut row scrolls horizontally, and nesting both inside a
 * vertically-scrolling native container is exactly the arrangement that produces gesture fights.
 * Separate hosts keep each one's gestures its own problem.
 */
export default function DashboardScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const insets = useSafeAreaInsets();
  const pages = useVisibleDeckPages();
  const { refresh } = useAttentionFetch();
  const [refreshing, setRefreshing] = React.useState(false);

  // Pull-to-refresh asks Lucid to write a new board, which is a real model turn — hence the
  // spinner staying up until it lands rather than resolving optimistically.
  const onRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  // Center into a readable column on a wide iPad; no-op on a phone (#304).
  const contentWidth = largeScreen ? Math.min(READABLE_CONTENT_WIDTH, windowWidth) : windowWidth;
  const gutter = Math.max(0, (windowWidth - contentWidth) / 2);
  const deckWidth = contentWidth - H_INSET * 2;

  // Everything on this screen has to be reachable without scrolling — a dashboard you have to
  // scroll isn't doing its job. So the Deck takes its preferred portrait height only if it fits,
  // and otherwise shrinks to whatever is left once the chrome has taken its share. The floating
  // tab bar used to need its own allowance here; since GH #96 `insets.bottom` already includes it
  // (see BAR_RESERVED), so adding it again would shrink the Deck by a bar's height for nothing.
  const reserved =
    insets.top +
    NAV_BAR_HEIGHT +
    insets.bottom +
    HEADING_BLOCK +
    JUMP_ROW_HEIGHT +
    CONTENT_GAP * 2 +
    24;
  const available = windowHeight - reserved;
  const deckH = Math.max(MIN_DECK_HEIGHT, Math.min(preferredDeckHeight(deckWidth), available));

  const headerRight = React.useCallback(() => <UserMenu />, []);

  return (
    <>
      {/* No title — the Deck is the headline. The bar stays (transparent) so the avatar has
          somewhere to live and the scroll inset is still applied. */}
      <Stack.Screen options={{ title: '', headerLargeTitle: false, headerRight }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          // The page is a fixed handful of blocks, not a list — an indicator here only ever
          // flickers over the card's edge on a short drag.
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          contentContainerStyle={[
            styles.content,
            // `insets.bottom` already clears the floating bar, so this only adds breathing room.
            { paddingHorizontal: gutter, paddingBottom: insets.bottom + 16 },
          ]}>
          {/* Nothing has anything to say — show the shortcuts alone rather than an empty board. */}
          {pages.length > 0 ? (
            <View style={{ paddingHorizontal: H_INSET }}>
              <Deck pages={pages} width={deckWidth} height={deckH} scheme={scheme} />
            </View>
          ) : null}

          <Text
            style={[
              styles.heading,
              { color: COLORS[scheme].foreground, marginHorizontal: H_INSET },
            ]}>
            Jump in
          </Text>

          <JumpRow scheme={scheme} inset={H_INSET} />
        </ScrollView>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    // Without a large title the nav bar is a thin transparent strip, so the Deck needs a little
    // air of its own or it crowds the avatar.
    paddingTop: 8,
    gap: CONTENT_GAP,
  },
  heading: {
    fontFamily: NATIVE_FONTS.bold,
    // Deliberately smaller than a section title. It labels the squircle row rather than
    // announcing it — the Deck above is the headline, and a 24pt line here competed with it.
    fontSize: 17,
    // The page dots sit just under the Deck, so the heading needs air above it or it collides.
    marginTop: 4,
  },
});
