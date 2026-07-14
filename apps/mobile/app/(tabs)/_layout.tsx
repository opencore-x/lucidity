import { useMemo } from 'react';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { LucidProvider, useLucid } from '@/hooks/useLucidAsk';
import { LucidAccessory } from '@/components/native/LucidAccessory';

export default function TabLayout() {
  // One room socket shared by the Code tab and the Lucid pod (both consume useLucid()).
  return (
    <LucidProvider>
      <Tabs />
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
 *  `useLucid()` re-renders this on every streaming token, but the tree is memoized on the
 *  `showAccessory` boolean, so the native tab bar only reconciles on its flips, not per token.
 *  `<LucidAccessory>` is its own context consumer, so it still re-renders live. */
function Tabs() {
  const { sessions, viewing, needsAttention } = useLucid();
  const working = Object.values(sessions).some((msgs) => msgs.some((m) => m.role === 'lucid' && m.state === 'streaming'));
  const showAccessory = viewing === null && (working || needsAttention.size > 0);

  return useMemo(
    () => (
    // onScrollDown: the tab bar collapses to a compact pill as you scroll a transcript, and
    // the accessory rides down into the `inline` placement alongside it (see usePlacement in
    // LucidAccessory). Needs a scroll view the tab controller can observe — verify on device.
    // sidebarAdaptable: on iPadOS 18+ the native tab bar adopts a sidebar (macOS too); no effect on
    // iPhone. This is the iPad "make it a real large-screen app" win — tab navigation becomes a
    // left sidebar instead of a bottom bar. Verify on the iPad Pro that the role="search" Lucid pod
    // and the BottomAccessory still read correctly in sidebar mode. (M9 #306/#307)
    <NativeTabs minimizeBehavior="onScrollDown" sidebarAdaptable>
      {showAccessory ? (
        <NativeTabs.BottomAccessory>
          <LucidAccessory />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name="(index)">
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="folder.fill" />
      </NativeTabs.Trigger>
      {/* Today removed for now — too many icons. Restore this trigger to bring it back. */}
      {/* <NativeTabs.Trigger name="(today)">
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sun.max.fill" />
      </NativeTabs.Trigger> */}
      <NativeTabs.Trigger name="(milestones)">
        <NativeTabs.Trigger.Label>Milestones</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="flag.fill" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(notes)">
        <NativeTabs.Trigger.Label>Notes</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="note.text" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(code)">
        <NativeTabs.Trigger.Label>Code</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="terminal.fill" />
      </NativeTabs.Trigger>
      {/* The Lucid pod: role="search" detaches it into its own trailing glass capsule,
          separated from the main cluster — the "assistant orb" spot, fully native. */}
      <NativeTabs.Trigger name="(ask)" role="search">
        <NativeTabs.Trigger.Label>Lucid</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sparkles" />
      </NativeTabs.Trigger>
      {/* Search removed for now — the search role is on Lucid so it detaches into its
          own trailing glass pod. Restore this trigger (and drop role from (ask)) to bring Search back. */}
      {/* <NativeTabs.Trigger name="(search)" role="search">
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="magnifyingglass" />
      </NativeTabs.Trigger> */}
    </NativeTabs>
    ),
    [showAccessory],
  );
}
