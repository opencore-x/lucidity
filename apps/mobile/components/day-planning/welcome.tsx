import { View, useWindowDimensions } from 'react-native';
import { PlanningButton, PlanningText } from './controls';

export function PlanningWelcome({ date, hasDraft, onSpeak, onType, onResume }: {
  date: string; hasDraft: boolean; onSpeak: () => void; onType: () => void; onResume: () => void;
}) {
  const { height, width } = useWindowDimensions();
  const compact = height < 750 || width < 375;
  return <View style={{ flexGrow: 1 }}>
    <View style={{ paddingTop: 0, gap: 18 }}>
      <PlanningText size={13} muted>{date}</PlanningText>
      <PlanningText size={compact ? 56 : 64} bold maxFontSizeMultiplier={1.3} style={{ letterSpacing: -3, lineHeight: compact ? 56 : 64 }}>{'What\nmatters\ntoday?'}</PlanningText>
      <PlanningText size={15} muted>{'Big plans. Small things.\nStart wherever you are.'}</PlanningText>
    </View>
    <View style={{ flexGrow: 1, minHeight: 32 }} />
    <View>
      <PlanningButton label={hasDraft ? 'Continue planning' : 'Talk through your day'} microphone={!hasDraft} onPress={hasDraft ? onResume : onSpeak} />
      <PlanningButton label={hasDraft ? 'Your draft is saved here' : 'I’d rather type'} secondary disabled={hasDraft} onPress={onType} />
    </View>
  </View>;
}
