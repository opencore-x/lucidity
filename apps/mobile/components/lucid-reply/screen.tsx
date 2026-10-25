import { Stack } from 'expo-router';
import { Host, List, Section, Text } from '@expo/ui/swift-ui';
import { disabled, fixedSize, font, lineLimit, listStyle, scrollDismissesKeyboard, textSelection } from '@/lib/ui/modifiers';
import { ActionRow, FormField, useNativePalette } from '@/components/automations/nativeRows';
import { usePrivateReply } from './use-reply';

export default function PrivateReplyScreen() {
  const state = usePrivateReply(), palette = useNativePalette();
  const wrapping = [lineLimit(), fixedSize({ horizontal: false, vertical: true })];
  return <>
    <Stack.Screen options={{ title: 'Private reply' }} />
    <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
      <List modifiers={[listStyle('insetGrouped'), font({ size: 17 }), scrollDismissesKeyboard('interactively')]}>
        <Section title="Lucid · Only you">
          <Text modifiers={[...wrapping, textSelection(true)]}>{state.loading ? 'Loading reply…' : state.data?.response ?? 'No reply available.'}</Text>
          {state.error ? <Text modifiers={wrapping}>{state.error}</Text> : null}
          <ActionRow label="Refresh" onPress={state.refresh} disabled={state.saving} />
        </Section>
        {state.data?.invocation.sharedReplyId ? <Section><Text modifiers={wrapping}>A copy has been shared to {state.destination}. Your original reply stays private.</Text></Section>
          : state.data?.response && !state.preview ? <Section>
            <Text modifiers={wrapping}>Only you can see this reply. Shared task changes and comments you asked Lucid to post remain visible to people with access.</Text>
            <ActionRow label={`Share to ${state.destination}`} onPress={state.begin} />
          </Section> : null}
        {state.preview && state.data && !state.data.invocation.sharedReplyId ? <Section title={`Preview for ${state.destination}`}>
          <Text modifiers={wrapping}>Everyone with access will see the text below. Edit out anything you want to keep private before posting.</Text>
          <FormField initial={state.preview.text} onChangeText={state.edit} multiline placeholder="Text to share" modifiers={[disabled(state.saving)]} />
          <ActionRow label={state.saving ? 'Posting…' : `Post to ${state.destination}`} onPress={state.share} disabled={!state.canShare} busy={state.saving} />
          <ActionRow label="Cancel" onPress={state.cancel} disabled={state.saving} />
        </Section> : null}
      </List>
    </Host>
  </>;
}
