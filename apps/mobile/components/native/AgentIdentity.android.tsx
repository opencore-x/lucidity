import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { AgentHandoff } from '@lucidity/shared';
import { RNMonogram } from './RNMonogram';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';

export function AgentIdentity({ handoff }: { handoff: AgentHandoff }) {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const owner = handoff.owner;
  return <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
    {owner ? <Pressable disabled={!owner.handle} accessibilityRole="button" accessibilityLabel={`View ${owner.name}’s profile`} onPress={() => {
      if (owner.handle) router.push({ pathname: '/profile/[handle]', params: { handle: owner.handle, userId: owner.id } });
    }} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 7, flexShrink: 1 }}>
      <RNMonogram {...owner} size={24} />
      <Text style={{ fontFamily: 'DMSans_600SemiBold', fontSize: 13, flexShrink: 1, color: COLORS[colorScheme].foreground }}>{owner.name}</Text>
    </Pressable> : null}
    <Text style={{ fontFamily: 'DMSans_400Regular', fontSize: 12, flexShrink: 1, color: COLORS[colorScheme].mutedForeground }}>{handoff.continuationOf ? 'Linked continuation' : handoff.kind === 'team-request' ? `Approved by ${handoff.approvedBy?.name ?? 'you'}` : `Agent · ${handoff.sender}`}</Text>
  </View>;
}
