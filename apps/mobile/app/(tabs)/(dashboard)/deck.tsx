import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { StudioButton, StudioPanel, StudioText } from '@/components/card-studio/controls';
import { useCardStudio } from '@/hooks/useCardStudio';
import {
  Platform,
  View,
  ScrollView,
  Text,
  StyleSheet,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { Stack, useRouter, type Href } from 'expo-router';
import { useNavigation, useNavigationState, useHeaderHeight } from 'expo-router/react-navigation';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { ActivityHeaderButton } from '@/components/native/ActivityHeaderButton';
import { useAutomationRefresh } from '@/components/automations/controls';
import { useAutomationStore } from '@/stores/automationStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DeckShelf } from '@/components/native/deck/DeckShelf';
import { Deck, preferredDeckHeight } from '@/components/native/deck/Deck';
import { useVisibleDeckPages } from '@/components/native/deck/registry';
import { JumpRow, CAPTURE_DESTINATIONS, type Destination } from '@/components/native/deck/JumpRow';
import { useOrganizations } from '@/hooks/useOrganizations';
import { PILL_HEIGHT } from '@/components/tabbar/theme';
import { TAB_BAR_BOTTOM_PADDING } from '@/components/tabbar/barGeometry';
import { useAttentionFetch } from '@/hooks/useAttention';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';

/** Side margin for the Deck and the squircle row. */
const H_INSET = 16;
/** Vertical gap between the Deck, the heading and the shortcut row. */
const CONTENT_GAP = 18;

/**
 * Dashboard cards retain the portrait pager on phones. Wide windows use two shelves,
 * with each card keeping its own native host and the page scrolling vertically as needed.
 */
export default function DashboardScreen() {
  const { data: myOrgs = [] } = useOrganizations();
  const firstOrg = myOrgs[0];
  // Straight to the surfaces rather than to the org page — one tap, not two. The
  // Team tab is where "the whole org" lives; these are the two things people
  // actually open.
  const teamDestinations = React.useMemo<Destination[]>(
    () =>
      firstOrg
        ? [
            {
              id: 'procurement',
              label: 'Requests',
              icon: 'shippingbox.fill',
              href: `/procurement/${firstOrg.id}`,
            },
            {
              id: 'standups',
              label: 'Standups',
              icon: 'person.2.fill',
              href: `/standups/${firstOrg.id}`,
            },
          ]
        : [],
    [firstOrg]
  );

  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const headerHeight = useHeaderHeight();
  const largeScreen = useIsLargeScreen();
  const insets = useSafeAreaInsets();
  const pages = useVisibleDeckPages();
  const studio = useCardStudio();
  const queryClient = useQueryClient();
  const { refresh } = useAttentionFetch(
    studio.hydrated && (studio.data?.preferences.order.includes('attention') ?? true)
  );
  const [refreshing, setRefreshing] = React.useState(false);

  // Pull-to-refresh asks Lucid to write a new board, which is a real model turn — hence the
  // spinner staying up until it lands rather than resolving optimistically.
  const onRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refresh(),
        studio.refetch(),
        queryClient.invalidateQueries({ queryKey: ['card-studio-weekly'] }),
        queryClient.invalidateQueries({ queryKey: ['githubConnection'] }),
        queryClient.invalidateQueries({ queryKey: ['githubContributions'] }),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [refresh, studio.refetch, queryClient]);

  // The compact pager retains its original width and aspect ratio.
  const contentWidth = largeScreen ? Math.min(READABLE_CONTENT_WIDTH, windowWidth) : windowWidth;
  const gutter = Math.max(0, (windowWidth - contentWidth) / 2);
  // The visible card is inset `H_INSET` from each side of the paging surface. The Deck itself
  // spans the full `contentWidth` (so a swipe reaches the edge); `cardWidth` is just the exposed
  // card, and it's what the 3:4 height is measured against so the proportions don't shift (#329).
  const cardWidth = contentWidth - H_INSET * 2;

  // Strictly the 3:4 portrait height, and nothing else gets a vote.
  //
  // This used to be clamped to whatever vertical space was left over, on the principle that a
  // dashboard you have to scroll isn't doing its job. But the clamp distorted the card from both
  // ends — Math.min squashed it when space was tight, and the MIN_DECK_HEIGHT floor stretched it
  // back past the ratio on a short screen — so the card visibly changed shape depending on the
  // device and on how much chrome happened to be around it. A card that keeps its proportions
  // and scrolls is better than one that's always in frame and always slightly wrong.
  const deckH = preferredDeckHeight(cardWidth);

  const router = useRouter();
  const navigation = useNavigation();
  const canGoBack = useNavigationState((state) => state.index > 0);
  useAutomationRefresh();
  const needsAttention = useAutomationStore(
    (state) => state.snapshot?.pendingRuns.some((run) => run.status !== 'running') ?? false
  );
  const openAutomations = React.useCallback(() => router.push('/automations' as Href), [router]);
  const automationsButton = React.useCallback(
    () => (
      <HeaderGlassButton
        systemImage="bolt.fill"
        accessibilityLabel={needsAttention ? 'Automations, results need attention' : 'Automations'}
        onPress={openAutomations}
        attention={needsAttention}
      />
    ),
    [openAutomations, needsAttention]
  );

  // The dashboard is also reachable through its Deck shortcut.
  const headerLeft = React.useCallback(
    () =>
      canGoBack ? (
        <HeaderGlassButton
          systemImage="chevron.left"
          accessibilityLabel="Back to my day"
          onPress={() => navigation.goBack()}
        />
      ) : (
        automationsButton()
      ),
    [canGoBack, navigation, automationsButton]
  );
  const headerRight = React.useCallback(
    () => (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {canGoBack && automationsButton()}
        {Platform.OS === 'ios' && <ActivityHeaderButton />}
        <UserMenu showActivity={Platform.OS !== 'ios'} />
      </View>
    ),
    [canGoBack, automationsButton]
  );

  return (
    <>
      {/* No title — the Deck is the headline. The bar stays (transparent) so the avatar has
          somewhere to live and the scroll inset is still applied. */}
      <Stack.Screen options={{ title: '', headerLargeTitle: false, headerLeft, headerRight }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          // The page is a fixed handful of blocks, not a list — an indicator here only ever
          // flickers over the card's edge on a short drag.
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          contentContainerStyle={[
            styles.content,
            // The dashboard scene is full-height (unlike the other tabs), so content bleeds
            // behind the translucent bar and reads through the glass — see `(tabs)/_layout.tsx`.
            // `insets.bottom` reads 0 in here (the shell zeroes it).
            //
            // The padding has to clear the whole bar, not just soften the overlap. With one
            // shortcut row a small value was fine because the page barely scrolled; with two,
            // the last row became unreachable — permanently under the bar with no scroll left
            // to lift it out, so its tiles simply couldn't be tapped.
            {
              paddingHorizontal: largeScreen ? 0 : gutter,
              paddingBottom: insets.bottom + PILL_HEIGHT + TAB_BAR_BOTTOM_PADDING + 16,
            },
          ]}>
          {/* Nothing has anything to say — show the shortcuts alone rather than an empty board. */}
          {pages.length > 0 ? (
            largeScreen ? (
              <DeckShelf
                pages={pages}
                width={windowWidth}
                availableHeight={
                  windowHeight -
                  headerHeight -
                  insets.bottom -
                  PILL_HEIGHT -
                  TAB_BAR_BOTTOM_PADDING -
                  68
                }
                fontScale={fontScale}
                scheme={scheme}
              />
            ) : (
              <Deck
                pages={pages}
                width={contentWidth}
                height={deckH}
                inset={H_INSET}
                scheme={scheme}
              />
            )
          ) : (
            <StudioPanel style={{ marginHorizontal: H_INSET }}>
              <StudioText size={26} bold>
                {studio.isPending ? 'Your deck is on its way.' : 'Make room for what matters.'}
              </StudioText>
              <StudioText muted>
                {studio.isPending
                  ? 'Loading your saved cards…'
                  : 'Pick a few cards to make this space yours.'}
              </StudioText>
              <StudioButton label="Add cards" onPress={() => router.push('/card-studio')} />
            </StudioPanel>
          )}
          <Text
            key={'Tasks grouped by-' + fontScale}
            style={[
              styles.heading,
              {
                color: COLORS[scheme].foreground,
                marginHorizontal: H_INSET,
                // Nudged past the row's own inset so the heading's left edge lines up with the
                // squircle text rather than the tile edge.
                marginLeft: H_INSET + 5,
              },
            ]}>
            Tasks grouped by
          </Text>

          <JumpRow scheme={scheme} inset={H_INSET} />

          <Text
            key={'Capture-' + fontScale}
            style={[
              styles.heading,
              {
                color: COLORS[scheme].foreground,
                marginHorizontal: H_INSET,
                marginLeft: H_INSET + 5,
              },
            ]}>
            Capture
          </Text>

          {/* Its own row rather than a fourth squircle above: that row is "tasks grouped by",
              and a journal entry isn't a grouping of tasks. */}
          <JumpRow scheme={scheme} inset={H_INSET} destinations={CAPTURE_DESTINATIONS} />

          {/* The team's daily surfaces, on the screen you land on.
              Procurement and standups used to be four taps down under Settings →
              Organizations, and nobody goes hunting in settings for the thing they
              do every morning — a feature nobody can find is a feature nobody has.
              The Team tab is the one-tap route from anywhere; this is the one you
              meet without looking for it. Absent entirely for the person in no
              organization, which is almost everybody. */}
          {teamDestinations.length > 0 ? (
            <>
              <Text
                style={[
                  styles.heading,
                  {
                    color: COLORS[scheme].foreground,
                    marginHorizontal: H_INSET,
                    marginLeft: H_INSET + 5,
                  },
                ]}>
                {firstOrg?.name ?? 'Your team'}
              </Text>
              <JumpRow scheme={scheme} inset={H_INSET} destinations={teamDestinations} />
            </>
          ) : null}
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
    fontFamily: FONTS.bold,
    // Deliberately smaller than a section title. It labels the squircle row rather than
    // announcing it — the Deck above is the headline, and a 24pt line here competed with it.
    fontSize: 13,
    // The page dots sit just under the Deck, so the heading needs air above it or it collides.
    marginTop: 4,
  },
});
