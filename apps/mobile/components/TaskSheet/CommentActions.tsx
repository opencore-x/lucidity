import { Host, Menu, Button, Image, ShareLink, HStack, Text, Section } from '@expo/ui/swift-ui';
import { accessibilityLabel, contentShape, disabled, frame, shapes } from '@/lib/ui/modifiers';
import { openContentReport } from '@/lib/reportContent';
import { canShareTask, taskShareUrl } from '@/lib/shareTask';
import { COLORS } from '@/lib/theme';

export function CommentActions({ taskId, commentId, scheme, details }: {
  taskId: string;
  commentId: string;
  scheme: 'light' | 'dark';
  details: string[];
}) {
  return <Host matchContents colorScheme={scheme} ignoreSafeArea="all">
    <Menu modifiers={[accessibilityLabel('Comment actions')]} label={
      <Image systemName="ellipsis" size={18} color={COLORS[scheme].mutedForeground}
        modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
    }>
      <Section>
        {details.map((detail) => <Button key={detail} label={detail} modifiers={[disabled(true)]} />)}
      </Section>
      <ShareLink item={taskShareUrl({ taskId, commentId })} modifiers={[disabled(!canShareTask({ taskId, commentId }))]}>
        <HStack><Image systemName="square.and.arrow.up" /><Text>Share comment</Text></HStack>
      </ShareLink>
      <Button label="Report comment" systemImage="flag" onPress={() => openContentReport('comment', commentId)} />
    </Menu>
  </Host>;
}
