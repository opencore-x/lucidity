import { Host, FieldGroup, Text, Button } from '@expo/ui';
import { Stack } from 'expo-router';
import { AI_CONSENT_DISCLOSURE } from '@lucidity/shared';
import { useAiConsent } from '@/hooks/useAiConsent';
import { useColorScheme } from '@/hooks/useColorScheme';
import { UNIVERSAL_FONT } from '@/lib/ui/universalFont';
import { openPrivacyPolicy } from '@/lib/legalLinks';

const textStyle = { fontFamily: UNIVERSAL_FONT, fontSize: 16 };

export default function AiFeaturesScreen() {
  const { colorScheme } = useColorScheme();
  const consent = useAiConsent();
  const { data, save } = consent;
  const on = data?.granted === true;
  const error = save.error?.message;
  const copy = (text: string) => <Text textStyle={textStyle}>{text}</Text>;
  return <>
    <Stack.Screen options={{ title: 'AI features', headerBackButtonDisplayMode: 'minimal' }} />
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <FieldGroup>
        {consent.error && <FieldGroup.Section title="Could not refresh">
          {copy(consent.error.message)}
          <Button label="Try again" onPress={() => { void consent.refetch(); }} />
        </FieldGroup.Section>}
        {data === undefined && !consent.error && <FieldGroup.Section>
          {copy(consent.fetchStatus === 'paused' ? 'Connect to the internet to load this setting.' : 'Loading…')}
        </FieldGroup.Section>}
        {data && !data.available && <FieldGroup.Section>
          {copy('AI suggestions and quick actions are not turned on for this account, so nothing is sent to an AI provider by Lucidity.')}
        </FieldGroup.Section>}
        {data?.available && <>
          <FieldGroup.Section title={on ? 'AI features are on' : 'AI features are off'}>
            {copy(AI_CONSENT_DISCLOSURE.body)}
            <Button testID="ai-consent-toggle" disabled={save.isPending}
              label={save.isPending ? 'Saving…' : on ? 'Turn off AI features' : 'Allow AI features'}
              onPress={() => save.mutate(!on)} />
          </FieldGroup.Section>
          <FieldGroup.Section>
            {copy(on
              ? 'Turning this off stops new suggestions and quick actions straight away, including any still waiting to run. Your tasks are not changed.'
              : 'While this is off, tasks are saved exactly as you write them and nothing is sent.')}
          </FieldGroup.Section>
        </>}
        {error && <FieldGroup.Section title="Could not finish">
          <Text textStyle={{ ...textStyle, color: colorScheme === 'dark' ? '#FF453A' : '#C62828' }}>{error}</Text>
        </FieldGroup.Section>}
        <FieldGroup.Section title="Your computer">
          {copy('Chat and Code run on the computer you connect, with the AI provider you chose there. This setting does not affect them.')}
          <Button label="Privacy policy" onPress={() => { void openPrivacyPolicy(); }} />
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  </>;
}
