import Constants from 'expo-constants';
import type { ReactNode } from 'react';
import { VStack } from '@expo/ui/swift-ui';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { agentCardContent } from '@/lib/agentMessagePresentation';
import { recallMarkdown } from '@/lib/recallSources';
import { COLORS } from '@/lib/theme';
import { background, cornerRadius, frame, padding, strokeBorder } from '@/lib/ui/modifiers';
import { AgentIdentity } from './AgentIdentity';
import { CodeSelectionContext } from './CodeSelectableText';
import { ExpandableAgentMessage } from './ExpandableAgentMessage';
import { MarkdownView } from './MarkdownView';

export function CodeAgentBubble({ dark, bottomInset = 12, children }: { dark: boolean; bottomInset?: number; children: ReactNode }) {
  return <VStack alignment="leading" modifiers={[
    padding({ horizontal: 14, top: 12, bottom: bottomInset }), frame({ maxWidth: Infinity, alignment: 'leading' }),
    background(dark ? '#C7A33E08' : '#8F741108'), cornerRadius(16),
    strokeBorder({ color: dark ? '#C7A33E80' : '#8F741180', shape: 'roundedRectangle', cornerRadius: 16, style: { lineWidth: 1 } }),
  ]}>{children}</VStack>;
}

export function CodeAgentCard({ message, content, scheme, selectable, onSelectionReply }: {
  message: Pick<AskMessage, 'agentHandoff' | 'requestId'>;
  content: NonNullable<ReturnType<typeof agentCardContent>>;
  scheme: 'light' | 'dark';
  selectable?: boolean;
  onSelectionReply?: (text: string) => void;
}) {
  const dark = scheme === 'dark';
  return <VStack spacing={8} alignment="leading" modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
    {content.label ? <AgentIdentity label={content.label} requestId={message.requestId} color={COLORS[scheme].mutedForeground} />
      : message.agentHandoff ? <AgentIdentity handoff={message.agentHandoff} requestId={message.requestId} robot /> : null}
    {content.body ? <CodeAgentBubble dark={dark} bottomInset={0}>
      <ExpandableAgentMessage text={content.body} color={COLORS[scheme].foreground} bottomInset={12} markdown={{
        preview: recallMarkdown(content.body, Constants.expoConfig?.scheme),
        renderFull: () => <CodeSelectionContext.Provider value={selectable ? { onReply: onSelectionReply } : null}>
          <MarkdownView content={content.body} dark={dark} />
        </CodeSelectionContext.Provider>,
      }} />
    </CodeAgentBubble> : null}
  </VStack>;
}
