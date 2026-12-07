import * as React from 'react';
import { Alert, Linking } from 'react-native';
import { Host, FieldGroup, Text, TextInput, Button, Picker, useNativeState } from '@expo/ui';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { MESSAGE_REPORT_REASONS, ContentReportTargetSchema, type MessageReportInput } from '@lucidity/shared';
import { messagingSafetyApi } from '@/api/messaging-safety';
import { useMessagingSafety } from '@/hooks/useMessagingSafety';
import { useMyUserId } from '@/hooks/useMe';
import { useColorScheme } from '@/hooks/useColorScheme';
import { UNIVERSAL_FONT } from '@/lib/ui/universalFont';

const reasons: Record<MessageReportInput['reason'], string> = {
  harassment: 'Harassment or bullying', hate: 'Hateful content', sexual_content: 'Sexual content',
  violence: 'Threats or violence', spam: 'Spam or scam', other: 'Something else',
};
type SafetyParams = { userId?: string; handle?: string; messageId?: string; contentType?: string; contentId?: string };
const textStyle = { fontFamily: UNIVERSAL_FONT, fontSize: 16 };

export default function MessagingSafetyScreen() {
  const params = useLocalSearchParams<SafetyParams>();
  // Remount form state when the selected person/message changes, including deep links.
  return <SafetyForm key={`${params.userId ?? ''}:${params.messageId ?? ''}:${params.contentType ?? ''}:${params.contentId ?? ''}`} {...params} />;
}

function SafetyForm({ userId: requestedUserId, handle, messageId, contentType, contentId }: SafetyParams) {
  const target = ContentReportTargetSchema.safeParse({ contentType, contentId });
  const hasContent = Boolean(contentType || contentId);
  const preview = useQuery({ queryKey: ['content-report-preview', contentType, contentId],
    queryFn: () => messagingSafetyApi.preview(target.data!), enabled: target.success });
  const me = useMyUserId();
  const selectedUserId = hasContent ? preview.data?.userId ?? undefined : requestedUserId;
  const userId = selectedUserId === me ? undefined : selectedUserId;
  const canReport = Boolean(hasContent ? target.success && preview.data && !preview.isError : messageId);
  const router = useRouter();
  const client = useQueryClient();
  const { colorScheme } = useColorScheme();
  const state = useMessagingSafety(userId);
  const blocks = useQuery({ queryKey: ['messaging-safety', 'blocks'], queryFn: messagingSafetyApi.blocks, enabled: !userId && !hasContent });
  const [reason, setReason] = React.useState<MessageReportInput['reason']>('harassment');
  const details = useNativeState('') as ReturnType<typeof import('@expo/ui/swift-ui').useNativeState<string>>;
  const reportId = React.useRef(uuidv7());
  const busy = React.useRef(false);
  const refresh = async () => {
    await Promise.all(['messaging-safety', 'connections', 'handleLookup', 'conversations'].map(key => client.invalidateQueries({ queryKey: [key] })));
  };
  const block = useMutation({ mutationFn: async (blocked: boolean) => {
    if (blocked) await messagingSafetyApi.block(userId!);
    else await messagingSafetyApi.unblock(userId!);
  }, onSuccess: refresh });
  const report = useMutation({ mutationFn: () => {
    const common = { id: reportId.current, reason, details: details.get().trim() };
    if (target.success) return messagingSafetyApi.reportContent({ ...common, ...target.data });
    return messagingSafetyApi.report({ ...common, messageId: messageId! });
  } });
  const [linkError, setLinkError] = React.useState<string>();
  const pending = block.isPending || report.isPending;
  const act = async (run: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    try { await run(); } catch { /* Mutations render their errors next to the action. */ }
    finally { busy.current = false; }
  };
  const selectedQuery = hasContent ? preview : userId ? state : blocks;
  const error = block.error?.message ?? report.error?.message ?? linkError;
  const copy = (text: string) => <Text textStyle={textStyle}>{text}</Text>;
  return <>
    <Stack.Screen options={{ title: hasContent ? 'Report content' : messageId ? 'Report message' : userId ? 'Messaging safety' : 'Blocked people', headerBackButtonDisplayMode: 'minimal' }} />
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <FieldGroup>
        {hasContent && !target.success && <FieldGroup.Section>{copy('This report link is invalid. Open the content and choose Report again.')}</FieldGroup.Section>}
        {selectedQuery.error && <FieldGroup.Section title="Could not refresh">
          {copy(selectedQuery.error.message)}
          <Button label="Try again" onPress={() => { void selectedQuery.refetch(); }} />
        </FieldGroup.Section>}
        {(!hasContent || target.success) && selectedQuery.data === undefined && !selectedQuery.error && <FieldGroup.Section>
          {copy(selectedQuery.fetchStatus === 'paused' ? 'Connect to the internet to load safety settings.' : 'Loading…')}
        </FieldGroup.Section>}
        {hasContent && userId && state.error && <FieldGroup.Section title="Could not load blocking settings">
          {copy(state.error.message)}
          <Button label="Try again" onPress={() => { void state.refetch(); }} />
        </FieldGroup.Section>}
        {userId && state.data && <FieldGroup.Section title={handle ? `@${handle}` : 'This person'}>
          {copy(state.data.blockedByMe
            ? 'You blocked this person. New direct messages and connection requests are stopped in both directions.'
            : 'Blocking stops new direct messages, typing updates and connection requests in both directions. Your existing messages remain available to report. Shared projects and organization work are unchanged.')}
          <Button label={block.isPending ? 'Saving…' : state.data.blockedByMe ? 'Unblock person' : 'Block person'} disabled={pending}
            onPress={() => {
              const blocked = !state.data.blockedByMe;
              Alert.alert(blocked ? 'Block this person?' : 'Unblock this person?', blocked
                ? 'Your connection will be removed. They will not be notified.'
                : 'This does not reconnect you. Both people must agree to a new connection before messaging resumes.', [
                { text: 'Cancel', style: 'cancel' },
                { text: blocked ? 'Block' : 'Unblock', style: blocked ? 'destructive' : 'default', onPress: () => { void act(() => block.mutateAsync(blocked)); } },
              ]);
            }} />
        </FieldGroup.Section>}
        {canReport && !report.isSuccess && <>
          <FieldGroup.Section title={messageId ? 'Why are you reporting this message?' : 'Why are you reporting this content?'}>
            <Picker selectedValue={reason} onValueChange={setReason} enabled={!pending} testID="message-report-reason">
              {MESSAGE_REPORT_REASONS.map(value => <Picker.Item key={value} value={value} label={reasons[value]} />)}
            </Picker>
            <TextInput value={details} placeholder="Details (optional, up to 2,000 characters)" multiline editable={!pending} testID="message-report-details" />
          </FieldGroup.Section>
          <FieldGroup.Section>
            {copy('The reported content and your explanation go to Lucidity support for review. The other person cannot see your report. Reports are kept for up to 90 days. Reporting does not block the person automatically.')}
            <Button label={report.isPending ? 'Sending…' : 'Send report'} disabled={pending} testID="message-report-submit" onPress={() => { void act(() => report.mutateAsync()); }} />
          </FieldGroup.Section>
        </>}
        {report.isSuccess && <FieldGroup.Section title="Report received">
          {copy(userId ? 'Your report is in the support review queue. You can also block this person above.' : 'Your report is in the support review queue.')}
        </FieldGroup.Section>}
        {userId && !messageId && !hasContent && <FieldGroup.Section>
          {copy('To report a message, touch and hold it in the conversation, then choose Report message.')}
        </FieldGroup.Section>}
        {!userId && !hasContent && blocks.data && <FieldGroup.Section title="Blocked people">
          {blocks.data.length === 0 && copy('You have not blocked anyone.')}
          {blocks.data.map(person => <Button key={person.userId} label={person.handle ? `@${person.handle}` : person.name ?? 'Person'}
            onPress={() => router.push({ pathname: '/messaging-safety', params: { userId: person.userId, handle: person.handle ?? '' } })} />)}
        </FieldGroup.Section>}
        {error && <FieldGroup.Section title="Could not finish">
          <Text textStyle={{ ...textStyle, color: colorScheme === 'dark' ? '#FF453A' : '#C62828' }} testID="message-safety-error">{error}</Text>
        </FieldGroup.Section>}
        <FieldGroup.Section title="Support">
          {copy('For help with safety, a review decision or an appeal, contact dev@opencore.in. If someone is in immediate danger, contact local emergency services.')}
          <Button label="Contact support" onPress={() => {
            void Linking.openURL('mailto:dev@opencore.in?subject=Messaging%20safety').catch(() => setLinkError('Email dev@opencore.in from your mail app.'));
          }} />
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  </>;
}
