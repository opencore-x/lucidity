import { agentMessageMeta, agentMessageTime, relativeMessageTime } from '@/lib/agentMessagePresentation';
import { useMessageTime } from '@/hooks/useMessageTime';
import { Button, HStack, RNHostView, Text, VStack } from '@expo/ui/swift-ui';
import { useRouter } from 'expo-router';
import type { AgentHandoff } from '@lucidity/shared';
import { Monogram } from './Monogram';
import { buttonStyle, disabled, contentShape, shapes, font, frame, foregroundStyle } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { Bot } from 'lucide-react-native';

function AgentActivityLabel({ label, prefix, color }: { label: string; prefix?: string; color: string }) {
  return <HStack alignment="center" spacing={6}>
    <RNHostView matchContents><Bot size={15} color={color} accessible={false} /></RNHostView>
    <Text modifiers={[font({ size: 12 }), foregroundStyle(color)]}>
      {prefix ? [
        <Text key="prefix" modifiers={[font({ size: 12, weight: 'semibold' })]}>{prefix}</Text>,
        ` · ${label}`,
      ] : label}
    </Text>
  </HStack>;
}

export function AgentIdentity(props: { requestId?: string } & (
  { handoff: AgentHandoff; robot?: boolean } | { label: string; prefix?: string; color: string }
)) {
  const router = useRouter();
  const now = useMessageTime();
  const { colorScheme } = useColorScheme();
  const at = agentMessageTime(props.requestId);
  if ('label' in props) {
    const label = at === undefined ? props.label : `${props.label} · ${relativeMessageTime(at, now)}`;
    return <AgentActivityLabel label={label} prefix={props.prefix} color={props.color} />;
  }
  const { handoff, robot } = props;
  const owner = handoff.owner;
  const label = agentMessageMeta(handoff, at, now);
  const color = COLORS[colorScheme].mutedForeground;
  return <VStack alignment="leading" spacing={0} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
    {owner ? <Button onPress={() => {
      if (owner.handle) router.push({ pathname: '/profile/[handle]', params: { handle: owner.handle, userId: owner.id } });
    }} modifiers={[buttonStyle('plain'), disabled(!owner.handle)]}>
      <HStack spacing={7} modifiers={[frame({ minHeight: 44 }), contentShape(shapes.rectangle())]}>
        <Monogram {...owner} size={24} />
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(COLORS[colorScheme].foreground)]}>{owner.name}</Text>
      </HStack>
    </Button> : null}
    {robot ? <AgentActivityLabel label={label} color={color} />
      : <Text modifiers={[font({ size: 12 }), foregroundStyle(color)]}>{label}</Text>}
  </VStack>;
}
