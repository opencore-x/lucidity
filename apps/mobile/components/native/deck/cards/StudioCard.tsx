import { RNHostView, VStack } from '@expo/ui/swift-ui';
import { frame } from '@/lib/ui/modifiers';
import { StudioCard as Content, type NewCardId } from '@/components/card-studio/StudioCard';
export function StudioCard({ id }: { id: NewCardId }) {
  return (
    <VStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
      <RNHostView>
        <Content id={id} />
      </RNHostView>
    </VStack>
  );
}
