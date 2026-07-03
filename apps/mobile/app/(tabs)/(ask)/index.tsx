import * as React from 'react';
import { View, Text, Pressable, ScrollView as RNScrollView, ActivityIndicator } from 'react-native';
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

function RepoChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 15, backgroundColor: active ? ACCENT : 'transparent', borderWidth: 1, borderColor: active ? ACCENT : MUTED }}>
      <Text style={{ color: active ? '#FFFFFF' : MUTED, fontSize: 13, fontWeight: active ? '600' : '400' }}>{label}</Text>
    </Pressable>
  );
}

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
  const hasTools = !!msg.tools && msg.tools.length > 0;
  const working = msg.state === 'streaming';

  if (msg.state === 'error') {
    return <UIText modifiers={[foregroundStyle('#FF6B6B'), font({ size: 15 }), fullWidthLeading]}>{msg.text}</UIText>;
  }
  if (working && !msg.text && !hasTools) {
    return <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 }), fullWidthLeading]}>Lucid is thinking…</UIText>;
  }

  // Copy the diff for a coding turn, else the raw markdown reply.
  const copyText = msg.diff ?? msg.text;
  const onCopy = () => {
    void Clipboard.setStringAsync(copyText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const diffForDisplay = msg.diff && msg.diff.length > 6000 ? msg.diff.slice(0, 6000) + '\n…(truncated — Copy for the full diff)' : msg.diff;

  return (
    <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading]}>
      {hasTools ? (
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12, design: 'monospaced' }), fullWidthLeading]}>
          {`🔧 ${msg.tools!.join(' · ')}${working ? '…' : ''}`}
        </UIText>
      ) : null}
      {msg.text ? <MarkdownView content={msg.text} dark={dark} /> : null}
      {msg.diff ? (
        <>
          <UIText modifiers={[foregroundStyle(ACCENT), font({ size: 12 }), fullWidthLeading]}>
            {msg.diff.trim() ? `✓ committed to ${msg.branch}` : 'No changes were needed.'}
          </UIText>
          {msg.diff.trim() ? <MarkdownView content={'```diff\n' + diffForDisplay + '\n```'} dark={dark} /> : null}
        </>
      ) : null}
      {msg.state === 'done' && copyText ? (
        <Button onPress={onCopy} modifiers={[buttonStyle('plain')]}>
          <HStack spacing={4} alignment="center">
            <Image systemName={copied ? 'checkmark' : 'doc.on.doc'} size={12} color={MUTED} />
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>
              {copied ? 'Copied' : msg.diff ? 'Copy diff' : 'Copy'}
            </UIText>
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

  const { messages, status, sending, closeCode, repos, send, briefing, code, reconnect } = useLucidAsk();
  const [repo, setRepo] = React.useState('');

  const headerRight = React.useCallback(() => {
    const disabled = sending || status !== 'open';
    return (
      <Pressable onPress={briefing} disabled={disabled} hitSlop={8}>
        <Text style={{ color: disabled ? MUTED : ACCENT, fontSize: 17 }}>Briefing</Text>
      </Pressable>
    );
  }, [briefing, sending, status]);

  // With a repo set, the composer sends a coding turn; otherwise a normal ask.
  const onSubmit = React.useCallback(
    (text: string) => {
      const r = repo.trim();
      if (r) code(r, text);
      else send(text);
    },
    [repo, code, send],
  );

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen options={{ title: 'Lucid', headerRight }} />
      <ConnectionBar status={status} closeCode={closeCode} onReconnect={reconnect} bg={colors.card} border={colors.border} />
      {repos.length > 0 ? (
        <RNScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border }}
          contentContainerStyle={{ alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 7 }}>
          <RepoChip label="💬 Chat" active={!repo} onPress={() => setRepo('')} />
          {repos.map((r) => (
            <RepoChip key={r.id} label={`📁 ${r.id}`} active={repo === r.id} onPress={() => setRepo(r.id)} />
          ))}
        </RNScrollView>
      ) : null}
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
          <LucidComposer
            placeholder={repo.trim() ? `What should Lucid change in ${repo.trim()}?` : 'Ask Lucid…'}
            onSubmit={onSubmit}
            disabled={sending}
          />
        </ZStack>
      </Host>
    </View>
  );
}
