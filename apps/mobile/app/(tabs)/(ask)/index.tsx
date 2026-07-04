import * as React from 'react';
import { View, Text, Pressable, ScrollView as RNScrollView, ActivityIndicator, Modal, TextInput } from 'react-native';
import { Stack } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Host, ZStack, VStack, ScrollView, Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  foregroundStyle,
  background,
  font,
  scrollDismissesKeyboard,
  defaultScrollAnchor,
  shapes,
  contentShape,
  onLongPressGesture,
} from '@expo/ui/swift-ui/modifiers';
import { MarkdownView } from '@/components/native/MarkdownView';
import { LucidComposer } from '@/components/native/LucidComposer';
import { RepoWheel } from '@/components/native/RepoWheel';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucidAsk, type AskMessage } from '@/hooks/useLucidAsk';

const ACCENT = '#0A84FF';
const MUTED = '#8E8E93';
const YELLOW = '#FFCC00'; // in-progress dot
const WARN = '#FF9F0A'; // amber — a state that needs attention on the Mac

const fullWidthLeading = frame({ maxWidth: Infinity, alignment: 'leading' });

// Original set, in the spirit of (not copied from) Claude Code's rotating spinner
// verbs — a plain "Thinking…" the whole time a turn is unpredictaby long reads as
// stuck; cycling a few playful words in Lucid's own voice feels alive instead.
const THINKING_WORDS = [
  'Thinking',
  'Mulling',
  'Pondering',
  'Sifting',
  'Weighing it up',
  'Chewing on it',
  'Piecing it together',
  'Untangling',
  'Working it out',
  'Turning it over',
];

function useThinkingWord(active: boolean): string {
  const [word, setWord] = React.useState(() => THINKING_WORDS[Math.floor(Math.random() * THINKING_WORDS.length)]!);
  React.useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      setWord((prev) => {
        const rest = THINKING_WORDS.filter((w) => w !== prev);
        return rest[Math.floor(Math.random() * rest.length)]!;
      });
    }, 1800);
    return () => clearInterval(id);
  }, [active]);
  return word;
}

/** Copy `text` on a long press (no button/icon), with a small "Copied" note that fades after a beat. */
function useCopyOnLongPress(text: string) {
  const [copied, setCopied] = React.useState(false);
  const modifiers = text
    ? [contentShape(shapes.rectangle()), onLongPressGesture(() => {
        void Clipboard.setStringAsync(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })]
    : [];
  return { copied, modifiers };
}

function CopiedNote({ copied }: { copied: boolean }) {
  if (!copied) return null;
  return <UIText modifiers={[foregroundStyle(MUTED), font({ size: 11 })]}>Copied</UIText>;
}

function UserBubble({ text }: { text: string }) {
  const { copied, modifiers } = useCopyOnLongPress(text);
  return (
    <VStack alignment="trailing" spacing={2} modifiers={[frame({ maxWidth: Infinity, alignment: 'trailing' })]}>
      <UIText
        modifiers={[
          foregroundStyle('#FFFFFF'),
          font({ size: 16 }),
          padding({ horizontal: 14, vertical: 9 }),
          background(ACCENT, shapes.roundedRectangle({ cornerRadius: 18 })),
          ...modifiers,
        ]}>
        {text}
      </UIText>
      <CopiedNote copied={copied} />
    </VStack>
  );
}

type ToolMark = { name: string; afterChars: number };
type Segment = { type: 'text'; text: string } | { type: 'tools'; names: string[] };

/** Interleave narration and tool calls in the order they actually happened (like
 *  the Claude Code CLI), instead of collapsing every tool call above the reply.
 *  Consecutive tool calls with no narration between them merge into one line. */
function buildSegments(text: string, tools: ToolMark[]): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const t of [...tools].sort((a, b) => a.afterChars - b.afterChars)) {
    const cut = Math.min(Math.max(t.afterChars, cursor), text.length);
    if (cut > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, cut) });
      cursor = cut;
    }
    const last = segments[segments.length - 1];
    if (last?.type === 'tools') last.names.push(t.name);
    else segments.push({ type: 'tools', names: [t.name] });
  }
  if (cursor < text.length) segments.push({ type: 'text', text: text.slice(cursor) });
  return segments;
}

function LucidBubble({ msg, dark }: { msg: AskMessage; dark: boolean }) {
  const hasTools = !!msg.tools && msg.tools.length > 0;
  const working = msg.state === 'streaming';
  // Copy the diff for a coding turn, else the raw markdown reply.
  const copyText = msg.diff ?? msg.text;
  const { copied, modifiers: copyModifiers } = useCopyOnLongPress(copyText);
  const thinkingWord = useThinkingWord(working && !msg.text && !hasTools);

  if (msg.state === 'error') {
    return (
      <VStack alignment="leading" spacing={2} modifiers={[fullWidthLeading, ...copyModifiers]}>
        <UIText modifiers={[foregroundStyle('#FF6B6B'), font({ size: 15 }), fullWidthLeading]}>{msg.text}</UIText>
        <CopiedNote copied={copied} />
      </VStack>
    );
  }
  if (msg.state === 'cancelled' && !msg.text && !hasTools) {
    return <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 }), fullWidthLeading]}>Stopped.</UIText>;
  }
  if (working && !msg.text && !hasTools) {
    return <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 }), fullWidthLeading]}>{`${thinkingWord}…`}</UIText>;
  }

  const diffForDisplay = msg.diff && msg.diff.length > 6000 ? msg.diff.slice(0, 6000) + '\n…(truncated)' : msg.diff;
  const segments = buildSegments(msg.text, msg.tools ?? []);

  return (
    <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading, ...copyModifiers]}>
      {segments.map((seg, i) =>
        seg.type === 'tools' ? (
          // One row per call — Claude Code/Codex/Gemini's own style — instead of a
          // wrench emoji with every name mashed onto one middot-joined line.
          <VStack key={`tools-${i}`} alignment="leading" spacing={2} modifiers={[fullWidthLeading]}>
            {seg.names.map((name, j) => (
              <UIText
                key={j}
                modifiers={[foregroundStyle(MUTED), font({ size: 12, design: 'monospaced' }), fullWidthLeading]}>
                {`●  ${name}${working && i === segments.length - 1 && j === seg.names.length - 1 ? '…' : ''}`}
              </UIText>
            ))}
          </VStack>
        ) : (
          <MarkdownView key={`text-${i}`} content={seg.text} dark={dark} />
        ),
      )}
      {msg.diff ? (
        <>
          <UIText modifiers={[foregroundStyle(ACCENT), font({ size: 12 }), fullWidthLeading]}>
            {msg.diff.trim() ? `✓ committed to ${msg.branch}` : 'No changes were needed.'}
          </UIText>
          {msg.diff.trim() ? <MarkdownView content={'```diff\n' + diffForDisplay + '\n```'} dark={dark} /> : null}
        </>
      ) : null}
      {msg.state === 'cancelled' ? (
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 }), fullWidthLeading]}>Stopped</UIText>
      ) : null}
      <CopiedNote copied={copied} />
    </VStack>
  );
}

function ConnectionBar({
  status,
  closeCode,
  daemonConnected,
  machine,
  onReconnect,
  bg,
  border,
}: {
  status: string;
  closeCode: number | null;
  daemonConnected: boolean;
  machine: string | null;
  onReconnect: () => void;
  bg: string;
  border: string;
}) {
  // Fully healthy — our socket is up AND the daemon is in the room. No bar.
  if (status === 'open' && daemonConnected) return null;

  // Each distinct failure point gets its own transparent, machine-named state.
  let label: string;
  let spinner = false;
  let retry = false;
  let dot: string | null = null;
  if (status === 'connecting') {
    label = `Connecting to ${machine ?? 'Lucid'}…`;
    spinner = true;
  } else if (status === 'open') {
    // Our socket is up, but the daemon isn't connected — the Mac is off/asleep or
    // the daemon isn't running. A phone retry won't help; it must come back on the Mac.
    label = `${machine ?? 'Your Mac'} is offline — start the Lucid daemon`;
    dot = WARN;
  } else if (closeCode === 4401) {
    label = 'Not signed in — sign in again';
    retry = true;
    dot = WARN;
  } else {
    label = `Can’t reach Lucid — same Wi‑Fi as ${machine ?? 'your Mac'}?`;
    retry = true;
    dot = '#FF6B6B';
  }

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: bg, borderBottomWidth: 1, borderBottomColor: border }}>
      {spinner ? <ActivityIndicator size="small" color={MUTED} /> : dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Text style={{ color: MUTED, fontSize: 13 }}>{label}</Text>
      {retry ? (
        <Pressable onPress={onReconnect} hitSlop={12}>
          <Text style={{ color: ACCENT, fontSize: 13, fontWeight: '600' }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function CloneRepoSheet({
  visible,
  onClose,
  cloneRepo,
  colors,
  scheme,
}: {
  visible: boolean;
  onClose: () => void;
  cloneRepo: (url: string, h: { onProgress: (t: string) => void; onDone: (id: string) => void; onError: (m: string) => void }) => void;
  colors: { card: string; border: string };
  scheme: 'dark' | 'light';
}) {
  const [url, setUrl] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [error, setError] = React.useState('');
  const fg = COLORS[scheme].foreground;

  const reset = () => {
    setUrl('');
    setBusy(false);
    setProgress('');
    setError('');
  };
  const close = () => {
    reset();
    onClose();
  };
  const start = () => {
    const u = url.trim();
    if (!u || busy) return;
    setBusy(true);
    setError('');
    setProgress('');
    cloneRepo(u, {
      onProgress: (t) => setProgress((p) => (p + t).slice(-1500)),
      onDone: () => close(), // hook already opened the new session
      onError: (m) => {
        setBusy(false);
        setError(m);
      },
    });
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <Pressable onPress={busy ? undefined : close} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 22 }}>
        <Pressable onPress={() => {}} style={{ backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 18, gap: 12 }}>
          <Text style={{ color: fg, fontSize: 17, fontWeight: '600' }}>Clone a repo</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            editable={!busy}
            placeholder="https://github.com/owner/repo.git"
            placeholderTextColor={MUTED}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onSubmitEditing={start}
            style={{ color: fg, fontSize: 15, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 }}
          />
          {error ? <Text style={{ color: '#FF6B6B', fontSize: 13 }}>{error}</Text> : null}
          {busy && progress ? (
            <Text numberOfLines={4} style={{ color: MUTED, fontSize: 12, fontFamily: 'Menlo' }}>
              {progress.trim()}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 18, marginTop: 2 }}>
            {busy ? <ActivityIndicator size="small" color={MUTED} /> : null}
            <Pressable onPress={close} disabled={busy} hitSlop={8}>
              <Text style={{ color: busy ? MUTED : ACCENT, fontSize: 16 }}>Cancel</Text>
            </Pressable>
            <Pressable onPress={start} disabled={busy || !url.trim()} hitSlop={8}>
              <Text style={{ color: busy || !url.trim() ? MUTED : ACCENT, fontSize: 16, fontWeight: '600' }}>Clone</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export default function AskLucidScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();

  const { messages, status, sending, closeCode, daemonConnected, machine, repos, activeSession, setActiveSession, openSessions, inProgress, submit, reconnect, stop, closeSession, cloneRepo } =
    useLucidAsk();
  const [showWheel, setShowWheel] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const NEW_REPO = '__new__';
  const wheelItems = React.useMemo(
    () => [
      { id: '', label: 'Lucid' },
      ...repos.map((r) => ({ id: r.id, label: r.id })),
      { id: NEW_REPO, label: '＋ New repo…' },
    ],
    [repos],
  );
  // A background session (not the one you're viewing) is working → dot on the ⊕.
  const bgBusy = React.useMemo(() => Array.from(inProgress).some((k) => k !== activeSession), [inProgress, activeSession]);
  const busyList = React.useMemo(() => Array.from(inProgress), [inProgress]);

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen options={{ title: activeSession ? activeSession : 'Lucid', headerShown: !showWheel }} />
      <ConnectionBar status={status} closeCode={closeCode} daemonConnected={daemonConnected} machine={machine} onReconnect={reconnect} bg={colors.card} border={colors.border} />
      {openSessions.length > 1 || repos.length > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <RNScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={{ alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7 }}>
            {openSessions.map((key) => {
              const isActive = key === activeSession;
              const busy = inProgress.has(key);
              return (
                <Pressable
                  key={key || 'chat'}
                  onPress={() => setActiveSession(key)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 5, borderRadius: 14, backgroundColor: isActive ? ACCENT : 'transparent', borderWidth: 1, borderColor: isActive ? ACCENT : colors.border }}>
                  {busy ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: YELLOW }} /> : null}
                  <Text numberOfLines={1} style={{ color: isActive ? '#FFFFFF' : COLORS[scheme].foreground, fontSize: 13, fontWeight: isActive ? '600' : '400' }}>
                    {key ? key : 'Lucid'}
                  </Text>
                  {isActive ? (
                    <Pressable onPress={() => closeSession(key)} hitSlop={10} style={{ marginLeft: 3, marginRight: -2 }}>
                      <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '500', opacity: 0.8 }}>×</Text>
                    </Pressable>
                  ) : null}
                </Pressable>
              );
            })}
          </RNScrollView>
          <Pressable onPress={() => setShowWheel(true)} hitSlop={8} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
            <Text style={{ color: ACCENT, fontSize: 22, fontWeight: '400' }}>⊕</Text>
            {bgBusy ? (
              <View style={{ position: 'absolute', top: 7, right: 11, width: 8, height: 8, borderRadius: 4, backgroundColor: YELLOW, borderWidth: 1, borderColor: colors.card }} />
            ) : null}
          </Pressable>
        </View>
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
            placeholder={activeSession ? `What should Lucid change in ${activeSession}?` : 'Ask Lucid…'}
            onSubmit={submit}
            onStop={() => stop(activeSession)}
            disabled={sending}
          />
        </ZStack>
      </Host>
      {showWheel ? (
        <RepoWheel
          items={wheelItems}
          active={activeSession}
          busy={busyList}
          onPick={(id) => {
            setShowWheel(false);
            if (id === NEW_REPO) setCloneOpen(true);
            else setActiveSession(id);
          }}
          onClose={() => setShowWheel(false)}
        />
      ) : null}
      <CloneRepoSheet
        visible={cloneOpen}
        onClose={() => setCloneOpen(false)}
        cloneRepo={cloneRepo}
        colors={colors}
        scheme={scheme}
      />
    </View>
  );
}
