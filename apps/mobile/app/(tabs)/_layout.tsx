import * as React from 'react';
import { View } from 'react-native';
import { Tabs } from 'expo-router/js-tabs';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LucidProvider, useLucid } from '@/hooks/useLucidAsk';
import { LucidTabBar } from '@/components/tabbar/LucidTabBar';
import { TabBarMenu } from '@/components/tabbar/TabBarMenu';
import { BAR_RESERVED } from '@/components/tabbar/geometry';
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
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { sessions, viewing, needsAttention } = useLucid();
  // Lives here rather than in the bar so the menu's dismiss backdrop can cover the whole screen;
  // inside the bar it would be clipped to the bar's own absolute box.
  const [menuOpen, setMenuOpen] = React.useState(false);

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

  const inflated = {
    ...realInsets,
    bottom: realInsets.bottom + BAR_RESERVED,
  };

  return (
    <View style={{ flex: 1 }}>
      {/* Every screen below this point — RN scroll views and the SwiftUI `List`s inside `Host`s
          alike — sees a bottom inset that already accounts for the floating bar. The native tab
          controller used to do this for us; an RN view doesn't, and the `List` screens carry no
          bottom padding of their own, so without this their last row hides under the bar. */}
      <SafeAreaInsetsContext.Provider value={inflated}>
        <Tabs
          screenOptions={{ headerShown: false }}
          tabBar={(props) => (
            <LucidTabBar
              state={props.state}
              navigation={props.navigation}
              insets={realInsets}
              scheme={scheme}
              // Only the env toggle hides this, and that's deliberate. The old FAB also hid
              // itself on Code (which has its own composer) and while the overlay was up, but
              // the capsule is structural now — anything that hides it per-route or per-state
              // resizes the pill underneath it. The overlay's scrim already covers the bar, and
              // Code's composer is a different control for a different session.
              showLucid={voiceMode}
              onLucidPress={openVoice}
              // Tapping the trigger toggles; dragging up *opens*. They're separate because a
              // drag-up while the menu is already open would otherwise close it, which reads as
              // the gesture failing rather than as a toggle.
              onMenuPress={() => setMenuOpen((v) => !v)}
              onMenuOpen={() => setMenuOpen(true)}
              menuOpen={menuOpen}
              accessory={showAccessory ? <LucidAccessory /> : null}
            />
          )}>
          <Tabs.Screen name="(dashboard)" />
          <Tabs.Screen name="(projects)" />
          <Tabs.Screen name="(code)" />
          <Tabs.Screen name="(search)" />
        </Tabs>
      </SafeAreaInsetsContext.Provider>
      <TabBarMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        insets={realInsets}
        scheme={scheme}
      />
      <VoiceOverlay />
      <TranscriptSheet />
    </View>
  );
}
