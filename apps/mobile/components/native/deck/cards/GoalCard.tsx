import { RNHostView, VStack } from '@expo/ui/swift-ui';
import { frame } from '@/lib/ui/modifiers';
import { GoalCard as Content } from '@/components/goals/goal-card';
export function GoalCard({ goalId }: { goalId?: string }) {
  return (
    <VStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
      <RNHostView>
        <Content goalId={goalId} />
      </RNHostView>
    </VStack>
  );
}
