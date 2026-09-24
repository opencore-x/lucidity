import { Pressable, ScrollView, Text, View } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import type { AgentCommandOption } from '@lucidity/shared';

type CommandHintsProps = {
  commands: AgentCommandOption[];
  message?: string;
  onSelect: (name: string) => void;
  onRetry?: () => void;
};

export function CommandHints({ commands, message, onSelect, onRetry }: CommandHintsProps) {
  const { colorScheme } = useColorScheme();
  const foreground = colorScheme === 'dark' ? '#FFFFFF' : '#000000';
  return (
    <View style={{ gap: 4, marginBottom: 8 }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: '#8E8E93' }}>Commands</Text>
      {message ? (
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 14, color: '#8E8E93' }}>{message}</Text>
          {onRetry ? (
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text style={{ color: foreground }}>Retry commands</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 210 }}>
          {commands.map((command) => (
            <Pressable
              key={command.name}
              onPress={() => onSelect(command.name)}
              accessibilityRole="button"
              accessibilityLabel={`/${command.name}. ${command.description}. ${command.argumentHint}`}
              style={{ minHeight: 48, paddingVertical: 8, gap: 3 }}>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: '600',
                  color: foreground,
                }}>{`/${command.name}`}</Text>
              <Text style={{ fontSize: 13, color: '#8E8E93' }}>{command.description}</Text>
              {command.argumentHint ? (
                <Text style={{ fontSize: 12, color: '#8E8E93' }}>{command.argumentHint}</Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
