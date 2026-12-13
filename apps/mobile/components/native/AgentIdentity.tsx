import { agentMessageMeta, agentMessageTime } from '@/lib/agentMessagePresentation';
import { useMessageTime } from '@/hooks/useMessageTime';
import { Button, HStack, Text, VStack } from '@expo/ui/swift-ui';
import { useRouter } from 'expo-router';
import type { AgentHandoff } from '@lucidity/shared';
import { Monogram } from './Monogram';
import { buttonStyle, disabled, contentShape, shapes, font, frame, foregroundStyle } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';

export function AgentIdentity({ handoff, requestId }: { handoff: AgentHandoff; requestId?: string }) {
  const router = useRouter();
  const now = useMessageTime();
  const { colorScheme } = useColorScheme();
  const owner = handoff.owner;
  return <VStack alignment="leading" spacing={0} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
    {owner ? <Button onPress={() => {
      if (owner.handle) router.push({ pathname: '/profile/[handle]', params: { handle: owner.handle, userId: owner.id } });
    }} modifiers={[buttonStyle('plain'), disabled(!owner.handle)]}>
      <HStack spacing={7} modifiers={[frame({ minHeight: 44 }), contentShape(shapes.rectangle())]}>
        <Monogram {...owner} size={24} />
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(COLORS[colorScheme].foreground)]}>{owner.name}</Text>
      </HStack>
    </Button> : null}
    <Text modifiers={[font({ size: 12 }), foregroundStyle(COLORS[colorScheme].mutedForeground)]}>
      {agentMessageMeta(handoff, agentMessageTime(requestId), now)}
    </Text>
  </VStack>;
}
