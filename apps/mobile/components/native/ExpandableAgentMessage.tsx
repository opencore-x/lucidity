import { useState } from 'react';
import { Button, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityHidden, accessibilityValue, buttonStyle, fixedSize, font, foregroundStyle, frame, lineLimit, onGeometryChange, opacity } from '@/lib/ui/modifiers';
import { AGENT_PREVIEW_LINES } from '@/lib/agentMessagePresentation';

/** Measure native wrapping, including Dynamic Type, without letting the hidden copy size the row. */
export function ExpandableAgentMessage({ text, color }: { text: string; color: string }) {
  const [expanded, setExpanded] = useState(false);
  const [fullHeight, setFullHeight] = useState(0);
  const [previewHeight, setPreviewHeight] = useState(0);
  const overflowing = fullHeight > previewHeight + 1 || text.split('\n').length > AGENT_PREVIEW_LINES;
  return <VStack alignment="leading" spacing={0} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
    <Text modifiers={[foregroundStyle(color), font({ size: 16 }),
      expanded ? lineLimit() : lineLimit(AGENT_PREVIEW_LINES),
      onGeometryChange(({ height }) => { if (!expanded) setPreviewHeight(height); }),
    ]}>{text}</Text>
    <VStack spacing={0} modifiers={[frame({ height: 0 }), opacity(0), accessibilityHidden(true)]}>
      <Text modifiers={[font({ size: 16 }), fixedSize({ horizontal: false, vertical: true }),
        onGeometryChange(({ height }) => setFullHeight(height)),
      ]}>{text}</Text>
    </VStack>
    {overflowing || expanded ? <Button onPress={() => setExpanded(value => !value)} modifiers={[buttonStyle('borderless'), accessibilityValue(expanded ? 'Expanded' : 'Collapsed')]}>
      <Text modifiers={[font({ size: 13 }), frame({ minHeight: 44 })]}>{expanded ? 'Show less' : 'Read more'}</Text>
    </Button> : null}
  </VStack>;
}
