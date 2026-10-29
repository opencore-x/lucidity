import { Button, HStack, Image, Text, VStack } from '@expo/ui/swift-ui';
import { background, buttonStyle, clipShape, disabled, font, foregroundStyle, frame, padding } from '@/lib/ui/modifiers';
import { progressTitles, useProgressActions, type ProgressNoticeProps } from './progressNoticeState';

export function ProgressNotice({ progress, requestId, active, readOnly, dark }: ProgressNoticeProps) {
  const actions = useProgressActions(requestId);
  const muted = dark ? '#AEAEB2' : '#636366';
  return <VStack alignment="leading" spacing={8} modifiers={[
    padding({ all: 14 }), frame({ maxWidth: Infinity, alignment: 'leading' }),
    background(dark ? '#1C1C1E' : '#F2F2F7'), clipShape('roundedRectangle', 12),
  ]}>
    <HStack spacing={8}>
      <Image systemName={progress.state === 'uncertain' ? 'questionmark.circle' : 'info.circle'} size={17} color={muted} />
      <Text modifiers={[font({ textStyle: 'subheadline', weight: 'semibold' })]}>{active ? progressTitles[progress.state] : 'Last progress check'}</Text>
    </HStack>
    <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle(muted)]}>
      {active ? progress.detail : `This turn has ended. ${progressTitles[progress.state]} was the last recorded status.`}
    </Text>
    {progress.assessment ? <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle(muted)]}>{`AI assessment: ${progress.assessment}`}</Text> : null}
    <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle(muted)]}>{new Date(progress.checkedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Text>
    {actions.error ? <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle(muted)]}>{actions.error}</Text> : null}
    {active && !readOnly ? <HStack spacing={16}>
      <Button onPress={() => void actions.check()}
        modifiers={[buttonStyle('borderless'), disabled(actions.pending || progress.state === 'checking')]}>
        <Text modifiers={[frame({ minHeight: 44 })]}>{actions.pending || progress.state === 'checking' ? 'Checking…' : 'Check again'}</Text>
      </Button>
      <Button role="destructive" onPress={actions.stop} modifiers={[buttonStyle('borderless')]}>
        <Text modifiers={[frame({ minHeight: 44 })]}>Stop…</Text>
      </Button>
    </HStack> : null}
  </VStack>;
}
