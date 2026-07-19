import { useMemo } from 'react';
import { View } from 'react-native';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { LucidProvider, useLucid } from '@/hooks/useLucidAsk';
import { LucidAccessory } from '@/components/native/LucidAccessory';
import { VoiceFab } from '@/components/native/voice/VoiceFab';
import { VoiceOverlay } from '@/components/native/voice/VoiceOverlay';
import { TranscriptSheet } from '@/components/native/voice/TranscriptSheet';

export default function TabLayout() {
  // One room socket shared by the Code tab and the global voice overlay (both consume useLucid()).
  //
  // The voice surfaces are siblings of <Tabs> rather than children of <NativeTabs>, which only
  // accepts triggers and its BottomAccessory. Mounting them here (inside LucidProvider) is what
  // makes `ask()`, the '' session, resume and turn queueing reusable without touching the
  // provider — the cost being that they don't reach pushed root-stack screens like project/[id].
  // Covering those means hoisting LucidProvider to the root layout (#326 follow-up).
  return (
    <LucidProvider>
      <View style={{ flex: 1 }}>
        <Tabs />
        <VoiceFab />
        <VoiceOverlay />
        <TranscriptSheet />
      </View>
    </LucidProvider>
  );
}

/** Inside the provider so it can read the room state: mounts the Lucid bottom accessory
 *  (iOS 26+). The `<NativeTabs.BottomAccessory>` must be a *direct* child of `<NativeTabs>`
 *  (it's located via `getFirstChildOfType`), so the visibility conditional lives here.
 *
 *  Shown only OFF the chat screens (`viewing === null`) — on a transcript it's redundant with
 *  the in-line thinking indicator + composer. Elsewhere it's a status/shortcut while you browse
 *  the app: it appears while a session streams AND lingers after one finishes
 *  (`needsAttention`) as a tap-to-jump shortcut, until you open that session.
 *
 *  CODE sessions only. The general chat ('') is excluded here as well as inside the accessory,
 *  or a voice turn would mount an accessory with nothing in it to show (#326).
 *
 *  `useLucid()` re-renders this on every streaming token, but the tree is memoized on the
 *  `showAccessory` boolean, so the native tab bar only reconciles on its flips, not per token.
 *  `<LucidAccessory>` is its own context consumer, so it still re-renders live. */
/** The general (no-repo) chat — voice-only since #326, so it never appears in the accessory. */
const CHAT_SESSION = '';

function Tabs() {
  const { sessions, viewing, needsAttention } = useLucid();
  const working = Object.entries(sessions).some(
    ([session, msgs]) =>
      session !== CHAT_SESSION && msgs.some((m) => m.role === 'lucid' && m.state === 'streaming')
  );
  const attention = Array.from(needsAttention).some((s) => s !== CHAT_SESSION);
  const showAccessory = viewing === null && (working || attention);

  return useMemo(
    () => (
    // onScrollDown: the tab bar collapses to a compact pill as you scroll a transcript, and
    // the accessory rides down into the `inline` placement alongside it (see usePlacement in
    // LucidAccessory). Needs a scroll view the tab controller can observe — verify on device.
    // sidebarAdaptable: on iPadOS 18+ the native tab bar adopts a sidebar (macOS too); no effect on
    // iPhone. This is the iPad "make it a real large-screen app" win — tab navigation becomes a
    // left sidebar instead of a bottom bar. Verify on the iPad Pro that the role="search" Search pod
    // and the BottomAccessory still read correctly in sidebar mode. (M9 #306/#307)
    <NativeTabs minimizeBehavior="onScrollDown" sidebarAdaptable>
      {showAccessory ? (
        <NativeTabs.BottomAccessory>
          <LucidAccessory />
        </NativeTabs.BottomAccessory>
      ) : null}
      {/* Dash · Projects · Code, with Search detached into its own pod. Milestones, Notes and
          Today are squircle shortcuts on the Dashboard (#320, components/native/deck/JumpRow.tsx).
          Lucid has no tab: a native trigger can't be tapped without navigating, and navigating
          would defeat the point — it has to arrive on the screen you're already reading. It's a
          FAB instead (#326, components/native/voice/VoiceFab.tsx). */}
      <NativeTabs.Trigger name="(dashboard)">
        {/* "Dash", not "Dashboard" — the long word crowds a five-item bar. */}
        <NativeTabs.Trigger.Label>Dash</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="square.grid.2x2.fill" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(projects)">
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="folder.fill" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(code)">
        <NativeTabs.Trigger.Label>Code</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="terminal.fill" />
      </NativeTabs.Trigger>
      {/* role="search" detaches this into its own trailing glass capsule, separated from the
          main cluster. It sat on Lucid while Search had no tab; now that Search is back it
          belongs on the thing it describes — only one trigger may carry the role. */}
      <NativeTabs.Trigger name="(search)" role="search">
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="magnifyingglass" />
      </NativeTabs.Trigger>
    </NativeTabs>
    ),
    [showAccessory],
  );
}
