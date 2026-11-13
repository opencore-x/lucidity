import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { Host, BottomSheet, Group, VStack, HStack, Spacer, Text, Button, Image, Rectangle, ProgressView, ScrollView } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, contentShape, controlSize, fixedSize, font, foregroundStyle, frame, padding,
  presentationDetents, presentationDragIndicator, shapes } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { overviewTimestamp, type ConversationOverviewSheetProps } from './overviewTypes';

export function ConversationOverviewSheet({ visible, label, repoLabel, overview, status, loading, notice, onRetry, onOpenSources, onClose }: ConversationOverviewSheetProps) {
  const { colorScheme } = useColorScheme();
  const { fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = React.useState<string[]>([]);
  const muted = colorScheme === 'dark' ? '#AEAEB2' : '#636366';
  const line = colorScheme === 'dark' ? '#48484A' : '#D1D1D6';
  const topics = overview ? [...overview.topics].reverse() : [];
  const updating = !notice && status === 'updating';
  const busy = !notice && (loading || updating);
  const feedback = updating ? (overview ? 'Updating activity…' : 'Creating activity…')
    : busy ? 'Loading activity…' : overview ? overviewTimestamp(overview.updatedAt) : 'Activity';
  const wrap = fixedSize({ horizontal: false, vertical: true });
  return <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={colorScheme}>
    <BottomSheet isPresented={visible} onIsPresentedChange={open => { if (!open) onClose(); }}>
      <Group modifiers={[presentationDetents(fontScale > 1.3 ? ['large'] : ['medium', 'large']), presentationDragIndicator('visible')]}>
        <VStack spacing={0} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
          <HStack spacing={12} modifiers={[padding({ horizontal: 24, top: 18, bottom: 12 })]}>
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ size: 17, weight: 'semibold' }), wrap]}>{label}</Text>
              <Text modifiers={[font({ size: 13 }), foregroundStyle(muted), wrap]}>{repoLabel}</Text>
            </VStack>
            <Spacer />
            <Button onPress={onClose} modifiers={[buttonStyle('plain'), frame({ width: 44, height: 44 }), accessibilityLabel('Close activity')]}>
              <Image systemName="xmark" size={17} color={muted} modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
            </Button>
          </HStack>
          <HStack spacing={8} modifiers={[frame({ minHeight: 20, maxWidth: Infinity, alignment: 'leading' }), padding({ horizontal: 24, bottom: 16 })]}>
            {busy ? <ProgressView modifiers={[controlSize('small')]} /> : null}
            <Text modifiers={[font({ size: 12 }), foregroundStyle(muted), wrap]}>{feedback}</Text>
          </HStack>
          <ScrollView>
            <VStack alignment="leading" spacing={24} modifiers={[padding({ horizontal: 24, bottom: 32 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
              {overview ? <VStack alignment="leading" spacing={12}>
                <Text modifiers={[font({ size: 26, weight: 'bold' }), wrap]}>{overview.title}</Text>
                <Text modifiers={[font({ size: 17 }), wrap]}>{overview.summary}</Text>
                {!overview.sourceVersion ? <Text modifiers={[font({ size: 12 }), foregroundStyle(muted), wrap]}>Source links will appear when this overview is updated from saved messages.</Text> : null}
              </VStack> : null}
              {notice ? <VStack alignment="leading" spacing={8}>
                <Text modifiers={[font({ size: 15 }), foregroundStyle(muted), wrap]}>{notice}</Text>
                {onRetry ? <Button label="Try again" onPress={onRetry} modifiers={[frame({ minHeight: 44 })]} /> : null}
              </VStack> : !overview && !busy ? <Text modifiers={[font({ size: 17 }), foregroundStyle(muted), wrap]}>
                An overview will appear after the first reply. It follows the conversation as its direction changes.
              </Text> : null}
              {topics.length ? <VStack alignment="leading" spacing={0}>
                {topics.map((topic, index) => {
                  const topicKey = topic.id ?? `${index}:${topic.title}`;
                  const open = index === 0 || expanded.includes(topicKey);
                  const toggle = () => setExpanded(current => current.includes(topicKey) ? current.filter(id => id !== topicKey) : [...current, topicKey]);
                  const heading = <HStack spacing={8} modifiers={[frame({ minHeight: 44, maxWidth: Infinity }), contentShape(shapes.rectangle())]}>
                    <Text modifiers={[font({ size: 17, weight: 'semibold' }), wrap]}>{topic.title}</Text>
                    <Spacer />
                    {index === 0 ? <Text modifiers={[font({ size: 12 }), foregroundStyle(muted)]}>Now</Text>
                      : <Image systemName={open ? 'chevron.down' : 'chevron.right'} size={11} color={muted} />}
                  </HStack>;
                  return <HStack key={topicKey} alignment="top" spacing={14} modifiers={[wrap]}>
                    {topics.length > 1 ? <VStack spacing={8} modifiers={[frame({ width: 12 }), padding({ top: 15 })]}>
                      <Image systemName={index === 0 ? 'circle.fill' : 'circle'} size={8} color={index === 0 ? undefined : muted} />
                      {index < topics.length - 1 ? <Rectangle modifiers={[foregroundStyle(line), frame({ width: 0.5, maxHeight: Infinity })]} /> : null}
                    </VStack> : null}
                    <VStack alignment="leading" spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ bottom: 24 })]}>
                      {index === 0 ? heading : <Button onPress={toggle} modifiers={[buttonStyle('plain'), contentShape(shapes.rectangle()), frame({ minHeight: 44, maxWidth: Infinity, alignment: 'leading' }), accessibilityLabel(`${topic.title}, ${open ? 'collapse' : 'expand'}`)]}>
                        {heading}
                      </Button>}
                      {open ? <VStack alignment="leading" spacing={10}>
                        <Text modifiers={[font({ size: 15 }), foregroundStyle(muted), wrap]}>{topic.summary}</Text>
                        {topic.sources?.length && onOpenSources ? <Button onPress={() => onOpenSources(topic.sources!)} modifiers={[buttonStyle('plain')]}>
                          <Text modifiers={[font({ size: 15 }), foregroundStyle('tint'), frame({ minHeight: 44 }), contentShape(shapes.rectangle())]}>Read original messages</Text>
                        </Button> : null}
                        {topic.decisions.map((decision, i) => {
                          const sources = topic.decisionSources?.[i];
                          const body = <HStack alignment="top" spacing={8} modifiers={[frame({ minHeight: sources?.length ? 44 : 0, maxWidth: Infinity, alignment: 'leading' }), contentShape(shapes.rectangle())]}>
                            <Text modifiers={[font({ size: 15 }), foregroundStyle(muted)]}>·</Text>
                            <Text modifiers={[font({ size: 15 }), wrap]}>{decision}</Text>
                            {sources?.length && onOpenSources ? <Image systemName="arrow.up.right" size={12} color={muted} /> : null}
                          </HStack>;
                          return sources?.length && onOpenSources ? <Button key={i} onPress={() => onOpenSources(sources)}
                            modifiers={[buttonStyle('plain'), accessibilityLabel(`Read original decision: ${decision}`)]}>{body}</Button>
                            : <Group key={i}>{body}</Group>;
                        })}
                      </VStack> : null}
                    </VStack>
                  </HStack>;
                })}
              </VStack> : null}
            </VStack>
          </ScrollView>
        </VStack>
      </Group>
    </BottomSheet>
  </Host>;
}
