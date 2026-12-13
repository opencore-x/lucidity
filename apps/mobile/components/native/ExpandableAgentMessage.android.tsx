import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AGENT_PREVIEW_LINES } from '@/lib/agentMessagePresentation';
import { FONTS } from '@/lib/fonts';

export function ExpandableAgentMessage({ text, color }: { text: string; color: string }) {
  const [expanded, setExpanded] = useState(false);
  const [lines, setLines] = useState(0);
  const overflowing = lines > AGENT_PREVIEW_LINES || text.split('\n').length > AGENT_PREVIEW_LINES;
  const style = { fontFamily: FONTS.regular, fontSize: 16, lineHeight: 24, color };
  return <View style={{ width: '100%' }}>
    <Text numberOfLines={expanded ? undefined : AGENT_PREVIEW_LINES} style={style}>{text}</Text>
    <Text accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      pointerEvents="none" style={[style, { position: 'absolute', width: '100%', opacity: 0 }]}
      onTextLayout={event => setLines(event.nativeEvent.lines.length)}>{text}</Text>
    {overflowing || expanded ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)} style={{ minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' }}>
      <Text style={{ fontFamily: FONTS.medium, fontSize: 13, color }}>{expanded ? 'Show less' : 'Read more'}</Text>
    </Pressable> : null}
  </View>;
}
