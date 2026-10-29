import { Pressable, Text, View } from 'react-native';
import { FONTS } from '@/lib/fonts';
import { SURFACES } from '@/lib/androidTheme';
import { progressTitles, useProgressActions, type ProgressNoticeProps } from './progressNoticeState';

export function ProgressNotice({ progress, requestId, active, readOnly, dark }: ProgressNoticeProps) {
  const actions = useProgressActions(requestId);
  const colors = SURFACES[dark ? 'dark' : 'light'];
  const detail = { fontFamily: FONTS.regular, fontSize: 14, color: colors.muted };
  const checking = actions.pending || progress.state === 'checking';
  return <View style={{ padding: 14, gap: 8, borderRadius: 12, backgroundColor: dark ? '#1C1C1E' : '#F2F2F7' }}>
    <Text accessibilityLiveRegion="polite" style={{ fontFamily: FONTS.semibold, fontSize: 15, color: colors.foreground }}>
      {active ? progressTitles[progress.state] : 'Last progress check'}
    </Text>
    <Text style={detail}>{active ? progress.detail : `This turn has ended. ${progressTitles[progress.state]} was the last recorded status.`}</Text>
    {progress.assessment ? <Text style={detail}>{`AI assessment: ${progress.assessment}`}</Text> : null}
    <Text style={[detail, { fontSize: 12 }]}>{new Date(progress.checkedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Text>
    {actions.error ? <Text accessibilityLiveRegion="polite" style={detail}>{actions.error}</Text> : null}
    {active && !readOnly ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
      <Pressable accessibilityRole="button" disabled={checking} accessibilityState={{ disabled: checking }}
        onPress={() => void actions.check()} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 }}>
        <Text style={[detail, { color: colors.accent }]}>{checking ? 'Checking…' : 'Check again'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={actions.stop} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 }}>
        <Text style={[detail, { color: colors.foreground }]}>Stop…</Text>
      </Pressable>
    </View> : null}
  </View>;
}
