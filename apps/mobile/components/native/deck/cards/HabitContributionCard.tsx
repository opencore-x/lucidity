import { RNHostView, VStack } from '@expo/ui/swift-ui';
import { frame } from '@/lib/ui/modifiers';
import { HabitContributionCard as Content } from '@/components/card-studio/habit-contribution-card';

export function HabitContributionCard({ habitId }: { habitId?: string }) {
  return (
    <VStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
      <RNHostView>
        <Content habitId={habitId} />
      </RNHostView>
    </VStack>
  );
}
