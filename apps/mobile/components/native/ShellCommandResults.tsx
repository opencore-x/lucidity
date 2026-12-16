import * as React from 'react';
import { Button, HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityLabel, background, buttonStyle, disabled, font, foregroundStyle, frame, lineLimit, padding, shapes, textSelection } from '@/lib/ui/modifiers';
import type { ShellCommand } from '@lucidity/shared';
import { shellStatus } from '@/lib/shellCommands';
import type { ShellCommandsView } from '@/hooks/useShellCommands';
import { useColorScheme } from '@/hooks/useColorScheme';

function ShellResult({ record, shell }: { record: ShellCommand; shell: ShellCommandsView }) {
  const [expanded, setExpanded] = React.useState(false);
  const { colorScheme } = useColorScheme();
  const long = record.output.length > 600 || record.output.split('\n').length > 8;
  const code = font({ design: 'monospaced', size: 13 });
  const stopping = record.state === 'stopping' || shell.stopId === record.id;
  return (
    <VStack alignment="leading" spacing={8} modifiers={[
      frame({ maxWidth: Infinity, alignment: 'leading' }),
      padding({ all: 12 }),
      background(colorScheme === 'dark' ? '#242424' : '#F2F2F7', shapes.roundedRectangle({ cornerRadius: 12 })),
    ]}>
      <Text modifiers={[code, textSelection(true)]}>{record.command}</Text>
      {record.output ? (
        <Text modifiers={[code, textSelection(true), ...(!expanded && long ? [lineLimit(8)] : [])]}>
          {!expanded && long ? record.output.slice(0, 600) : record.output}
        </Text>
      ) : null}
      {long && <Button label={expanded ? 'Show less' : 'Show full output'} onPress={() => setExpanded(value => !value)} />}
      {record.truncated && <Text modifiers={[font({ size: 12 }), foregroundStyle('secondary')]}>Earlier output was truncated.</Text>}
      <HStack>
        <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>{stopping ? 'Stopping…' : shellStatus(record)}</Text>
        <Spacer />
        {record.state === 'running' && shell.stop && (
          <Button label="Stop" onPress={() => void shell.stop?.(record)}
            modifiers={[disabled(stopping), accessibilityLabel('Stop shell command')]} />
        )}
        {record.state === 'running' && shell.useHere && <Button label="Use on this device" onPress={shell.useHere} />}
      </HStack>
    </VStack>
  );
}

export function ShellCommandResults({ shell }: { shell: ShellCommandsView }) {
  return (
    <VStack alignment="leading" spacing={10} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      {shell.records.map(record => <ShellResult key={record.id} record={record} shell={shell} />)}
      {shell.pending ? (
        <VStack alignment="leading" spacing={6}>
          <Text modifiers={[font({ size: 13, design: 'monospaced' })]}>{shell.pending.command}</Text>
          <Text modifiers={[font({ size: 14 })]}>Waiting for your computer…</Text>
        </VStack>
      ) : null}
      {shell.notice ? <Text modifiers={[font({ size: 13 })]}>{shell.notice}</Text> : null}
      {shell.unresolved ? (
        <VStack alignment="leading" spacing={6}>
          <Text modifiers={[font({ size: 13, design: 'monospaced' })]}>{shell.unresolved.command}</Text>
          <Text modifiers={[font({ size: 14 })]}>The command outcome is uncertain. Check your computer before trying again.</Text>
          <Button label="Dismiss" modifiers={[buttonStyle('plain')]} onPress={shell.dismissUncertain} />
        </VStack>
      ) : null}
    </VStack>
  );
}
