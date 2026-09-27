import { View } from 'react-native';
import { PlanningButton, PlanningText } from './controls';

export function PlanningWelcome({ greeting, previousCount, onSpeak, onType, onManual }: {
  greeting: string; previousCount: number; onSpeak: () => void; onType: () => void; onManual: () => void;
}) {
  return <View style={{ flexGrow: 1, gap: 24, paddingTop: 36 }}>
    <PlanningText muted>{greeting}</PlanningText>
    <PlanningText size={44} bold>{'What matters\ntoday?'}</PlanningText>
    <PlanningText size={18} muted>Talk it through. We’ll help you turn what’s on your mind into a plan.</PlanningText>
    <View style={{ flexGrow: 1, minHeight: 48 }} />
    {previousCount > 0 && <PlanningText muted>{`${previousCount} unfinished ${previousCount === 1 ? 'task' : 'tasks'} from your last plan. You can bring them forward when you’re ready.`}</PlanningText>}
    <View style={{ gap: 4 }}>
      <PlanningButton label="Talk through my day" microphone onPress={onSpeak} />
      <PlanningButton label="I’d rather type" secondary onPress={onType} />
      <PlanningButton label="Choose tasks myself" secondary onPress={onManual} />
    </View>
  </View>;
}
