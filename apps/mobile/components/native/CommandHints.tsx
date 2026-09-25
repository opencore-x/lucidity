import { Button, ScrollView, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  padding,
} from '@/lib/ui/modifiers';
import type { AgentCommandOption } from '@lucidity/shared';

export type CommandHintsProps = {
  commands: AgentCommandOption[];
  message?: string;
  onSelect: (name: string) => void;
  onRetry?: () => void;
};

/** Command rows and lookup status, hosted in the separate panel above the input. */
export function CommandHints({ commands, message, onSelect, onRetry }: CommandHintsProps) {
  return (
    <VStack
      spacing={4}
      alignment="leading"
      modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle('#8E8E93')]}>
        Commands
      </Text>
      {message ? (
        <VStack alignment="leading" spacing={4}>
          <Text modifiers={[font({ size: 14 })]}>{message}</Text>
          {onRetry ? <Button label="Retry commands" onPress={onRetry} /> : null}
        </VStack>
      ) : (
        <ScrollView
          // A fixed height makes the bottom stack overflow SwiftUI's keyboard safe area.
          // Keep the usual cap, but let the list yield space to the input and controls.
          modifiers={[
            frame({ minHeight: 0, maxHeight: Math.min(commands.length * 82, 210), maxWidth: Infinity }),
          ]}>
          <VStack spacing={0} alignment="leading">
            {commands.map((command) => (
              <Button
                key={command.name}
                onPress={() => onSelect(command.name)}
                modifiers={[
                  buttonStyle('plain'),
                  accessibilityLabel(
                    `/${command.name}. ${command.description}. ${command.argumentHint}`
                  ),
                ]}>
                <VStack
                  spacing={3}
                  alignment="leading"
                  modifiers={[
                    frame({ minHeight: 44, maxWidth: Infinity, alignment: 'leading' }),
                    padding({ vertical: 8 }),
                  ]}>
                  <Text
                    modifiers={[font({ size: 16, weight: 'semibold' })]}>{`/${command.name}`}</Text>
                  <Text modifiers={[font({ size: 13 }), foregroundStyle('#8E8E93')]}>
                    {command.description}
                  </Text>
                  {command.argumentHint ? (
                    <Text modifiers={[font({ size: 12 }), foregroundStyle('#8E8E93')]}>
                      {command.argumentHint}
                    </Text>
                  ) : null}
                </VStack>
              </Button>
            ))}
          </VStack>
        </ScrollView>
      )}
    </VStack>
  );
}
