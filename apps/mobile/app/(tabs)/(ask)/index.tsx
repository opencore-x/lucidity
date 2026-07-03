import * as React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { Stack } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Host, ZStack, VStack, HStack, ScrollView, Button, Image, Text as UIText } from '@expo/ui/swift-ui';
import { frame, padding, foregroundStyle, background, font, buttonStyle, scrollDismissesKeyboard, defaultScrollAnchor, shapes } from '@expo/ui/swift-ui/modifiers';
import { MarkdownView } from '@/components/native/MarkdownView';
import { LucidComposer } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucidAsk, type AskMessage } from '@/hooks/useLucidAsk';

const ACCENT = '#0A84FF';
const MUTED = '#8E8E93';

const fullWidthLeading = frame({ maxWidth: Infinity, alignment: 'leading' });

function UserBubble({ text }: { text: string }) {
  return (
    <HStack modifiers={[frame({ maxWidth: Infinity, alignment: 'trailing' })]}>
      <UIText
        modifiers={[
          foregroundStyle('#FFFFFF'),
          font({ size: 16 }),
          padding({ horizontal: 14, vertical: 9 }),
          background(ACCENT, shapes.roundedRectangle({ cornerRadius: 18 })),
        ]}>
        {text}
      </UIText>
    </HStack>
  );
}

function LucidBubble({ msg, dark }: { msg: AskMessage; dark: boolean }) {
  const [copied, setCopied] = React.useState(false);

  if (msg.state === 'streaming' && !msg.text) {
    return <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 }), fullWidthLeading]}>Lucid is thinking…</UIText>;
  }
  if (msg.state === 'error') {
    return <UIText modifiers={[foregroundStyle('#FF6B6B'), font({ size: 15 }), fullWidthLeading]}>{msg.text}</UIText>;
  }

  const onCopy = () => {
    void Clipboard.setStringAsync(msg.text); // copy the raw markdown source, not the rendered view
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <VStack alignment="leading" spacing={4} modifiers={[fullWidthLeading]}>
      <MarkdownView content={msg.text} dark={dark} />
      {msg.state === 'done' ? (
        <Button onPress={onCopy} modifiers={[buttonStyle('plain')]}>
          <HStack spacing={4} alignment="center">
            <Image systemName={copied ? 'checkmark' : 'doc.on.doc'} size={12} color={MUTED} />
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>{copied ? 'Copied' : 'Copy'}</UIText>
          </HStack>
        </Button>
      ) : null}
    </VStack>
  );
}

function ConnectionBar({
  status,
  closeCode,
  onReconnect,
  bg,
  border,
}: {
  status: string;
  closeCode: number | null;
  onReconnect: () => void;
  bg: string;
  border: string;
}) {
  if (status === 'open') return null;
  const connecting = status === 'connecting';
  const label = connecting
    ? 'Connecting to Lucid…'
    : closeCode === 4401
      ? 'Not authorized — sign in again.'
      : 'Not connected to Lucid.';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: bg, borderBottomWidth: 1, borderBottomColor: border }}>
      {connecting ? <ActivityIndicator size="small" color={MUTED} /> : null}
      <Text style={{ color: MUTED, fontSize: 13 }}>{label}</Text>
      {!connecting ? (
        <Pressable onPress={onReconnect} hitSlop={12}>
          <Text style={{ color: ACCENT, fontSize: 13, fontWeight: '600' }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export default function AskLucidScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();

  const { messages, status, sending, closeCode, send, briefing, reconnect } = useLucidAsk();

  const headerRight = React.useCallback(() => {
    const disabled = sending || status !== 'open';
    return (
      <Pressable onPress={briefing} disabled={disabled} hitSlop={8}>
        <Text style={{ color: disabled ? MUTED : ACCENT, fontSize: 17 }}>Briefing</Text>
      </Pressable>
    );
  }, [briefing, sending, status]);

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen options={{ title: 'Lucid', headerRight }} />
      <ConnectionBar status={status} closeCode={closeCode} onReconnect={reconnect} bg={colors.card} border={colors.border} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        {/* ZStack so the scroll content sits behind the translucent glass composer;
            SwiftUI floats the bottom-aligned composer above the keyboard natively. */}
        <ZStack alignment="bottom" modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
          <ScrollView modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity }), defaultScrollAnchor('bottom'), scrollDismissesKeyboard('interactively')]}>
            <VStack spacing={12} alignment="leading" modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 16, top: 16, bottom: 96 })]}>
              {messages.length === 0 ? (
                <UIText modifiers={[foregroundStyle(MUTED), font({ size: 16 }), frame({ maxWidth: Infinity, alignment: 'center' }), padding({ vertical: 80, horizontal: 24 })]}>
                  Ask Lucid about your day — your tasks, what to focus on, or a quick briefing.
                </UIText>
              ) : (
                messages.map((m) =>
                  m.role === 'user' ? <UserBubble key={m.id} text={m.text} /> : <LucidBubble key={m.id} msg={m} dark={dark} />,
                )
              )}
            </VStack>
          </ScrollView>
          <LucidComposer placeholder="Ask Lucid…" onSubmit={send} disabled={sending} />
        </ZStack>
      </Host>
    </View>
  );
}
