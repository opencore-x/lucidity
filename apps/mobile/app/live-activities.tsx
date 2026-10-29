import * as React from 'react';
import { Host, List, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { Stack } from 'expo-router';
import { listStyle } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { CodingActivity, useCodingActivitySetting } from '@/lib/codingActivity';

export default function LiveActivitiesSettings() {
  const { colorScheme } = useColorScheme();
  const { enabled, available, error, refresh } = useCodingActivitySetting();
  const [saving, setSaving] = React.useState(false);
  return <>
    <Stack.Screen options={{ title: 'Live Activities', headerBackButtonDisplayMode: 'minimal' }} />
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <List modifiers={[listStyle('insetGrouped')]}>
        <Section footer={<Text>See your coding sessions and requests for input on the Lock Screen. Repository and worktree names are visible there; conversation text stays in Lucidity.</Text>}>
          {CodingActivity ? <Toggle label="Follow coding sessions" isOn={enabled} onIsOnChange={async value => {
            if (saving || !CodingActivity) return;
            setSaving(true);
            try {
              await CodingActivity.setEnabled(value);
              useCodingActivitySetting.setState({ enabled: value, error: null });
              await refresh();
            } catch (e) { useCodingActivitySetting.setState({ error: e instanceof Error ? e.message : 'Could not change this setting.' }); }
            finally { setSaving(false); }
          }} /> : <Text>Install the latest iOS build to use Live Activities.</Text>}
        </Section>
        <Section>
          <Text>Open Lucidity while a session is running to start following. Updates can then continue while your phone is locked, for up to eight hours. Swiping the activity away turns following off.</Text>
        </Section>
        {!available && <Section><Text>Live Activities are not available from your server yet.</Text></Section>}
        {error && <Section title="Could not update"><Text>{error}</Text></Section>}
      </List>
    </Host>
  </>;
}
