import * as React from 'react';
import { View } from 'react-native';
import { Tabs } from 'expo-router/js-tabs';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LucidProvider, useLucid } from '@/hooks/useLucidAsk';
import { LucidTabBar } from '@/components/tabbar/LucidTabBar';
import { BAR_RESERVED } from '@/components/tabbar/constants';
import { LucidAccessory } from '@/components/native/LucidAccessory';
import { VoiceOverlay } from '@/components/native/voice/VoiceOverlay';
import { TranscriptSheet } from '@/components/native/voice/TranscriptSheet';
import { useVoiceOverlayStore } from '@/stores/voiceOverlayStore';
import { useEnvStore } from '@/stores/envStore';
import { useColorScheme } from '@/hooks/useColorScheme';

/**
 * The tab shell.
 *
 * Was `NativeTabs` (`expo-router/unstable-native-tabs`) until GH #96 — see
 * `components/tabbar/LucidTabBar.tsx` for why it's hand-rolled now. The short version is that a
 * native trigger cannot be tapped without navigating, which made a Lucid slot impossible and
 * forced it into a FAB.
 *
 * `Tabs` comes from `expo-router/js-tabs`; the same symbol is still re-exported from
 * `expo-router` itself but is deprecated there.
 */
export default function TabLayout() {
  return (
    <LucidProvider>
      <TabShell />
    </LucidProvider>
  );
}

/**
 * Inside the provider so it can read room state for the accessory — `TabLayout` renders
 * `LucidProvider`, so it sits outside its own context and can't call `useLucid()` itself.
 */
function TabShell() {
  // Captured above the inflated provider below, so the bar positions against the *real* home
  // indicator rather than against its own reserved height.
  const realInsets = useSafeAreaInsets();
  const openVoice = useVoiceOverlayStore((s) => s.openVoice);
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const { sessions, viewing, needsAttention } = useLucid();

  // The accessory's visibility was the parent's job under NativeTabs and still is: it shows only
  // while you're OFF a transcript (`viewing === null`), where it's a status line and a
  // tap-to-jump shortcut. On a transcript it duplicates the in-line thinking indicator.
  // `LucidAccessory` self-guards the empty case, but this gate is not its own — without it the
  // accessory reappears over the chat it's describing.
  const working = Object.entries(sessions).some(
    ([session, msgs]) =>
      session !== '' && msgs.some((m) => m.role === 'lucid' && m.state === 'streaming')
  );
  const attention = Array.from(needsAttention).some((s) => s !== '');
  const showAccessory = viewing === null && (working || attention);

  // How much of the screen the floating bar owns, measured from the very bottom.
  const barClearance = realInsets.bottom + BAR_RESERVED;

  // Inside a scene that's already been shortened by `barClearance` the home indicator is cleared
  // too, so anything asking for the bottom inset from in there must get 0 — otherwise it adds the
  // same 34pt a second time. Total clearance for an RN child is unchanged from the old inflated
  // context (`realInsets.bottom + BAR_RESERVED`); it's just paid by the frame now, not the number.
  const sceneInsets = { ...realInsets, bottom: 0 };

  return (
    <View style={{ flex: 1 }}>
      <SafeAreaInsetsContext.Provider value={sceneInsets}>
        <Tabs
          // Every scene is shortened by exactly the space the bar occupies, rather than being told
          // about it. Inflating the RN safe-area context — the first attempt — only reaches RN
          // components that call `useSafeAreaInsets()`; it can't reach a SwiftUI `List` inside a
          // `Host`, which reads UIKit's own safe area and so still ran its last row under the bar.
          // Five screens are that shape (Today, Notes, Milestones, Projects, Search), and so is the
          // chat: its `Host` floor is what the composer and fab column dock against, so both sat
          // behind the bar. Shortening the scene's frame fixes every one of them at once, because
          // UIKit derives each `Host`'s safe area from where its frame actually lands — which is
          // exactly what `UITabBarController` was doing for us before the bar was hand-rolled.
          screenOptions={({ route }) => ({
            headerShown: false,
            // Only Code keeps the frame-shortening: its composer and fab column dock to the Host
            // floor, so they must sit *above* the bar, not bleed behind it. Every other tab runs
            // full-height so its content scrolls *behind* the translucent glass; those screens
            // reserve the bar's height themselves — the Dashboard's RN ScrollView with bottom
            // padding, the SwiftUI list screens with a `ListBottomInset` row (see
            // `components/native/ListBottomInset`).
            sceneStyle: { paddingBottom: route.name === '(code)' ? barClearance : 0 },
          })}
          tabBar={(props) => (
            <LucidTabBar
              state={props.state}
              navigation={props.navigation}
              insets={realInsets}
              // Only the env toggle hides this, and that's deliberate. The old FAB also hid
              // itself on Code (which has its own composer) and while the overlay was up, but
              // the capsule is structural now — anything that hides it per-route or per-state
              // resizes the row next to it. The overlay's scrim already covers the bar, and
              // Code's composer is a different control for a different session.
              showLucid={voiceMode}
              onLucidPress={openVoice}
              accessory={showAccessory ? <LucidAccessory /> : null}
            />
          )}>
          <Tabs.Screen name="(dashboard)" />
          <Tabs.Screen name="(projects)" />
          <Tabs.Screen name="(code)" />
          <Tabs.Screen name="(search)" />
        </Tabs>
      </SafeAreaInsetsContext.Provider>
      <VoiceOverlay />
      <TranscriptSheet />
    </View>
  );
}
