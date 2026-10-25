import { Stack } from 'expo-router';
import { KeyboardAvoidingView, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Action, Copy, Field, Panel, useAutomationColors } from '@/components/automations/controls';
import { usePrivateReply } from './use-reply';

export default function PrivateReplyScreen() {
  const state = usePrivateReply(), colors = useAutomationColors(), insets = useSafeAreaInsets();
  return <>
    <Stack.Screen options={{ title: 'Private reply' }} />
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="height">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: insets.bottom + 24 }}>
        <Panel>
          <Copy title>Lucid · Only you</Copy>
          <Copy>{state.loading ? 'Loading reply…' : state.data?.response ?? 'No reply available.'}</Copy>
          {state.error ? <Copy>{state.error}</Copy> : null}
          <Action label="Refresh" onPress={state.refresh} disabled={state.saving} secondary />
        </Panel>
        {state.data?.invocation.sharedReplyId ? <Panel><Copy>A copy has been shared to {state.destination}. Your original reply stays private.</Copy></Panel>
          : state.data?.response && !state.preview ? <Panel>
            <Copy>Only you can see this reply. Shared task changes and comments you asked Lucid to post remain visible to people with access.</Copy>
            <Action label={`Share to ${state.destination}`} onPress={state.begin} />
          </Panel> : null}
        {state.preview && state.data && !state.data.invocation.sharedReplyId ? <Panel>
          <Copy title>Preview for {state.destination}</Copy>
          <Copy>Everyone with access will see the text below. Edit out anything you want to keep private before posting.</Copy>
          <Field label="Text to share" value={state.preview.text} onChangeText={state.edit} multiline editable={!state.saving} />
          <Action label={state.saving ? 'Posting…' : `Post to ${state.destination}`} onPress={state.share} disabled={!state.canShare} />
          <Action label="Cancel" onPress={state.cancel} disabled={state.saving} secondary />
        </Panel> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  </>;
}
