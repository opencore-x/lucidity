import { useState, type ReactNode } from 'react';
import { Button, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityHidden, accessibilityValue, buttonStyle, contentShape, fixedSize, font, foregroundStyle, frame, lineLimit, onGeometryChange, opacity, padding, shapes } from '@/lib/ui/modifiers';
import { AGENT_PREVIEW_LINES } from '@/lib/agentMessagePresentation';

/** Measure native wrapping, including Dynamic Type, without letting the hidden copy size the row. */
export function ExpandableAgentMessage({ text, color, markdown, bottomInset = 0 }: {
  text: string;
  color: string;
  markdown?: { preview: string; renderFull: () => ReactNode };
  bottomInset?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [fullHeight, setFullHeight] = useState(0);
  const [previewHeight, setPreviewHeight] = useState(0);
  const overflowing = fullHeight > previewHeight + 1 || text.split('\n').length > AGENT_PREVIEW_LINES;
  const showDisclosure = overflowing || expanded;
  const showFullMarkdown = !!markdown && (expanded || (fullHeight > 0 && previewHeight > 0 && !overflowing));
  const preview = markdown?.preview ?? text;
  const limitedText = <Text markdownEnabled={!!markdown} modifiers={[foregroundStyle(color), font({ size: 16 }),
    expanded && !markdown ? lineLimit() : lineLimit(AGENT_PREVIEW_LINES),
    ...(markdown ? [fixedSize({ horizontal: false, vertical: true })] : []),
    onGeometryChange(({ height }) => { if (markdown || !expanded) setPreviewHeight(height); }),
  ]}>{preview}</Text>;
  return <VStack alignment="leading" spacing={0} modifiers={[
    frame({ maxWidth: Infinity, alignment: 'leading' }),
    ...(!showDisclosure && bottomInset ? [padding({ bottom: bottomInset })] : []),
  ]}>
    {markdown ? <>
      {showFullMarkdown ? markdown.renderFull() : null}
      {/* Keep the width-constrained measurement when the full renderer is visible. */}
      <VStack alignment="leading" modifiers={[frame({ maxWidth: Infinity, height: showFullMarkdown ? 0 : undefined, alignment: 'leading' }),
        opacity(showFullMarkdown ? 0 : 1), accessibilityHidden(showFullMarkdown)]}>
        {limitedText}
      </VStack>
    </> : limitedText}
    <VStack spacing={0} modifiers={[frame({ height: 0 }), opacity(0), accessibilityHidden(true)]}>
      <Text markdownEnabled={!!markdown} modifiers={[font({ size: 16 }), fixedSize({ horizontal: false, vertical: true }),
        onGeometryChange(({ height }) => setFullHeight(height)),
      ]}>{preview}</Text>
    </VStack>
    {showDisclosure ? <Button onPress={() => setExpanded(value => !value)} modifiers={[buttonStyle('borderless'), accessibilityValue(expanded ? 'Expanded' : 'Collapsed')]}>
      <Text modifiers={[font({ size: 15, weight: 'medium' }), frame({ minHeight: 44 }), contentShape(shapes.rectangle())]}>{expanded ? 'Show less' : 'Read more'}</Text>
    </Button> : null}
  </VStack>;
}
