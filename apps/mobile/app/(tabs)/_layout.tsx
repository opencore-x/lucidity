import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { LucidProvider } from '@/hooks/useLucidAsk';

export default function TabLayout() {
  return (
    // One room socket shared by the Code tab and the Lucid pod (both consume useLucid()).
    <LucidProvider>
      <NativeTabs>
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
    </LucidProvider>
  );
}
