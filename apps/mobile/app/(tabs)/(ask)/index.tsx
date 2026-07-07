import * as React from 'react';
import { View, Text, Pressable, ScrollView as RNScrollView, ActivityIndicator, Modal, TextInput } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { Host, ZStack, VStack, HStack, ScrollView, Image, Button, Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  foregroundStyle,
  background,
  font,
  buttonStyle,
  glassEffect,
  scrollDismissesKeyboard,
  defaultScrollAnchor,
  shapes,
  contentShape,
  onLongPressGesture,
  onTapGesture,
  symbolEffect,
} from '@expo/ui/swift-ui/modifiers';
import { MarkdownView } from '@/components/native/MarkdownView';
import { LucidComposer, type LucidComposerHandle } from '@/components/native/LucidComposer';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
import { RepoWheel } from '@/components/native/RepoWheel';
import { ConnectionToast, connStateOf, useStableConnState } from '@/components/native/ConnectionToast';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucidAsk, type AskMessage } from '@/hooks/useLucidAsk';

const ACCENT = '#0A84FF';
const MUTED = '#8E8E93';
const YELLOW = '#FFCC00'; // in-progress dot
// Understated glass bubble for the user's own messages — a translucent charcoal
// (light-gray in light mode) that lets the ambient field bleed through, instead of
// a loud saturated-blue fill that reads as a default-iMessage clone.
const BUBBLE = { light: '#EAEAEC', dark: '#2A2A2E' } as const;
const BUBBLE_FG = { light: '#1C1C1E', dark: '#FFFFFF' } as const;

const fullWidthLeading = frame({ maxWidth: Infinity, alignment: 'leading' });

/** A bare `+` for the nav header — no glassEffect of its own, since iOS 26 glasses header
 *  items automatically. Opens the new-session picker (replaces the old ⊕ in the tab strip). */
function HeaderNewTabButton({ onPress, scheme }: { onPress: () => void; scheme: 'dark' | 'light' }) {
  return (
    <Host matchContents colorScheme={scheme}>
      <Button onPress={onPress} modifiers={[buttonStyle('plain'), frame({ width: 32, height: 32 })]}>
        <Image systemName="plus" size={18} color={ACCENT} />
      </Button>
    </Host>
  );
}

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

function UserBubble({ text, scheme }: { text: string; scheme: 'dark' | 'light' }) {
  const { copied, modifiers } = useCopyOnLongPress(text);
  return (
    <VStack alignment="trailing" spacing={2} modifiers={[frame({ maxWidth: Infinity, alignment: 'trailing' })]}>
      <UIText
        modifiers={[
          foregroundStyle(BUBBLE_FG[scheme]),
          font({ size: 16 }),
          padding({ horizontal: 15, vertical: 9 }),
          background(BUBBLE[scheme], shapes.roundedRectangle({ cornerRadius: 20 })),
          glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 20 }),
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
    // Real animated icon: a native SF Symbol that shimmers via `variableColor`,
    // inline with the rotating word — no floating overlay to mis-align over the text.
    return (
      <HStack spacing={7} modifiers={[fullWidthLeading]}>
        <Image
          systemName="sparkles"
          size={16}
          color={ACCENT}
          modifiers={[
            symbolEffect(
              { effect: 'variableColor', fillStyle: 'cumulative', playbackStyle: 'reversing', inactiveLayers: 'dim' },
              { options: { repeat: 'continuous' } },
            ),
          ]}
        />
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 })]}>{`${thinkingWord}…`}</UIText>
      </HStack>
    );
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
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const glowIdle = useEnvStore((s) => s.glowIdle);

  const { messages, status, sending, closeCode, daemonConnected, machine, repos, activeSession, setActiveSession, openSessions, needsAttention, hydrated, submit, reconnect, stop, closeSession, cloneRepo, getSnapshot, getDiagLog } =
    useLucidAsk();
  // Debounced so a brief socket flap (e.g. the daemon restarting) doesn't flash the toast.
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode));
  const [diagOpen, setDiagOpen] = React.useState(false);
  const composerRef = React.useRef<LucidComposerHandle>(null);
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
  const attentionList = React.useMemo(() => Array.from(needsAttention), [needsAttention]);
  // Show the fan wheel when explicitly opened OR when there are no open tabs (activeSession
  // null). Gated on `hydrated` so a returning user's restored session doesn't flash the wheel.
  const wheelVisible = hydrated && (showWheel || activeSession == null);

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen
        options={{
          title: activeSession ? activeSession : 'Lucid',
          headerShown: !wheelVisible,
          // Transparent so the ambient field bleeds to the very top behind a floating
          // title (Gemini-style), instead of a flat bar clipping the gradient. Content
          // below is inset by `headerHeight` to compensate for the now-overlapping bar.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          // Status dot on the LEFT (tap → room diagnostics); a bare + on the RIGHT opens a new
          // session. iOS 26 glasses both header items automatically, so neither adds its own chrome.
          headerLeft: () => <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />,
          // Blur the native composer first (RN Keyboard.dismiss can't resign a SwiftUI field)
          // so the fan wheel opens in full, not squeezed above the keyboard.
          headerRight: () => <HeaderNewTabButton onPress={() => { composerRef.current?.dismissKeyboard(); setShowWheel(true); }} scheme={scheme} />,
        }}
      />
      {/* Ambient glow behind the chat — the user picks the style (or Off) in
          Settings → Chat Glow. Absolute-fill, first painted child so every sibling
          (strip, transcript, toast, wheel) layers above it. */}
      <ChatGlow style={glowStyle} thinking={sending} idleEnabled={glowIdle} scheme={scheme} />
      {/* Everything below the transparent header is inset by its height so the ambient
          field shows through up top, but the strip/transcript aren't clipped by it. */}
      {!wheelVisible ? (
      <View style={{ flex: 1, paddingTop: headerHeight }}>
      {openSessions.length > 0 ? (
        // Show the strip whenever any tab is open — even a single one — so its close ×
        // is always reachable to close down to the repo wheel.
        // Transparent so the ambient glow shows through the gaps between the glass capsules;
        // nudged down a touch and with no hairline (the pills carry their own chrome now).
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: 'transparent', marginTop: 8 }}>
          <RNScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7 }}>
            {/* One Host wraps the whole pill row (like ConnectionToast) so each tab is a
                native Liquid Glass capsule; the RN ScrollView still owns horizontal scroll. */}
            <Host matchContents colorScheme={scheme}>
              <HStack spacing={6}>
                {openSessions.map((key) => {
                  const isActive = key === activeSession;
                  const attention = needsAttention.has(key);
                  return (
                    <HStack
                      key={key || 'chat'}
                      spacing={5}
                      modifiers={[
                        padding({ horizontal: 11, vertical: 6 }),
                        // Tint the active tab rather than a flat fill (keeps the glass material alive).
                        glassEffect({ glass: { variant: 'regular', interactive: true, ...(isActive ? { tint: ACCENT } : {}) }, shape: 'capsule' }),
                        contentShape(shapes.capsule()),
                        onTapGesture(() => setActiveSession(key)),
                      ]}>
                      {attention ? <Image systemName="circle.fill" size={7} color={YELLOW} /> : null}
                      <UIText modifiers={[foregroundStyle(isActive ? '#FFFFFF' : COLORS[scheme].foreground), font({ size: 13, weight: isActive ? 'semibold' : 'regular' })]}>
                        {key ? key : 'Lucid'}
                      </UIText>
                      {/* Close ×: its own tap gesture on the inner symbol (not a nested Button)
                          so it closes without the button-in-button trap. */}
                      {isActive ? (
                        <Image
                          systemName="xmark"
                          size={11}
                          color="#FFFFFF"
                          modifiers={[contentShape(shapes.circle()), onTapGesture(() => closeSession(key))]}
                        />
                      ) : null}
                    </HStack>
                  );
                })}
              </HStack>
            </Host>
          </RNScrollView>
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
                  m.role === 'user' ? <UserBubble key={m.id} text={m.text} scheme={scheme} /> : <LucidBubble key={m.id} msg={m} dark={dark} />,
                )
              )}
            </VStack>
          </ScrollView>
          <LucidComposer
            ref={composerRef}
            placeholder={activeSession ? `What should Lucid change in ${activeSession}?` : 'Ask Lucid…'}
            onSubmit={submit}
            onStop={() => { if (activeSession != null) stop(activeSession); }}
            disabled={sending}
          />
        </ZStack>
      </Host>
      </View>
      ) : null}
      {/* Connection status as a floating Liquid Glass toast — absolutely positioned just
          above the composer (rides up with the keyboard), so it never shifts the layout. */}
      <ConnectionToast state={connState} machine={machine} onReconnect={reconnect} colorScheme={scheme} />
      <RoomDiagnostics
        visible={diagOpen}
        onClose={() => setDiagOpen(false)}
        getSnapshot={getSnapshot}
        getDiagLog={getDiagLog}
        scheme={scheme}
        colors={colors}
      />
      {wheelVisible ? (
        <RepoWheel
          items={wheelItems}
          active={activeSession ?? ''}
          busy={attentionList}
          dismissible={activeSession != null}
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
