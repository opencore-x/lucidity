import { historyGapLabel, historyGapRow } from '@/lib/historyGap';
import { useTranscriptRows } from '@/components/code/use-transcript-rows';
import Reanimated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useHistoryScroll } from '@/components/code/use-history-scroll';
import type { OlderHistory } from '@/lib/historyPages';
import { CodeReplyDraftPreview, SentCodeReplyReference } from '@/components/code/CodeReplyReference';
import { codeReplyMessageId, type CodeReplyDraft } from '@/lib/codeMessageReply';
import type { ConversationSource } from '@lucidity/shared';
import type { CodeMessageReply } from '@/hooks/useCodeMessageReply';
import { formatProviderErrorDetail, providerErrorHint } from '@lucidity/shared';
import { ChatAttachments } from '@/components/code/chat-attachments';
import { AgentIdentity } from './AgentIdentity';
import { ExpandableAgentMessage } from './ExpandableAgentMessage';
import { useRevealedText } from '@/hooks/useRevealedText';
import { useTurnConnectionNotice } from '@/hooks/useTurnConnectionNotice';
import { CodeHistoryRecovery } from '@/components/code/CodeHistoryRecovery';
import type { ConversationRefresh } from '@/hooks/useConversationRefresh';
import { isIncompleteReply } from '@/lib/turnRecovery';
import { ProgressNotice } from '@/components/code/ProgressNotice';
import { FileAttachment } from './FileAttachment';
import { CodeEmptyState } from '@/components/code/CodeEmptyState';
import { playVideo } from '@/lib/playVideo';
import { retryLine } from '@/lib/retryStatus';
import { ArtifactCards } from '@/components/code/artifact-cards';
import type { DiffChanges } from '@/lib/diffChanges';
import { noteChatRender, perf } from '@/lib/perfMeter';
import { watchFrames } from '@/lib/perfMonitor';
import { useQueuedMessageEditing } from '@/hooks/useQueuedMessageEditing';
import { useOutboxQueue } from '@/hooks/useOutboxQueue';
import { canResendTurn, isActiveTurn, isPendingTurn, isQueuedTurn, transcriptMessages, stoppableTurn } from '@/lib/chat-transcript';
import { QueueStrip } from '@/components/native/queued-messages';
import * as React from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image as RNImage,
  Keyboard,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { speakAloud, stopAloud, useAloudSpeaking } from '@/lib/voice/tts/speaker';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { MarkdownView } from '@/components/native/MarkdownView';
import { ThinkingOrb, type OrbState } from '@/components/native/thinking-orb';
import {
  LucidComposer,
  type LucidComposerHandle,
  type ComposerVoice,
} from '@/components/native/LucidComposer';
import { frame, glassEffect } from '@/lib/ui/modifiers';
import type { ModelRole } from '@/stores/daemonConfigStore';
import { useTabBarStore } from '@/stores/tabBarStore';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { getSharedRoomClient } from '@/lib/roomClient';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { workingLogText } from '@/lib/workingLog';
import type { ComposerImage } from '@/lib/imageAttachments';

import { useChromeInsets } from '@/components/tabbar/chrome';
import {
  MUTED,
  FAB_ICON_SIZE,
  FAB_DIAMETER,
  turnOutcome,
  useThinkingWord,
  useElapsedSeconds,
  formatElapsed,
  orbStateForTurn,
  toolLineLabel,
  turnStatusText,
  useCodeColumn,
  TRANSCRIPT_INSET,
  type ToolMark,
  type EmptyNote,
} from './lucidChatShared';

// The platform-neutral half of this surface, shared verbatim with `lucidChat.tsx`.
export * from './lucidChatShared';

/**
 * Android twin of the two Lucid surfaces — the Lucid pod (general chat) and the Code tab (repo
 * coding). This is the feature the whole daemon exists for, so the port is whole rather than a
 * floor: every bubble state, the tool line, the working orb, the elapsed counter, the queue strip,
 * the interrupt fabs and the windowed transcript are all here. What changes is the material.
 *
 * Five things work differently enough to be worth reading before editing.
 *
 * **The transcript is a plain `ScrollView`, not a virtualized list.** So is the iOS one: bubbles
 * have wildly variable heights (markdown, diffs, working logs) and a recycler guesses them badly,
 * so both platforms render a WINDOW of the newest messages and grow it as you scroll back. The
 * window is the cost control, not virtualization.
 *
 * **Bottom anchoring is ours to do.** SwiftUI has `defaultScrollAnchor('bottom')`, which pins the
 * bottom edge when the content size changes. React Native has nothing equivalent, so
 * `onContentSizeChange` does it by hand: pin to the end when the user is already there, and when
 * the window has just grown, scroll by exactly the height that was inserted above so the rows
 * under the finger stay put. The `flexGrow: 1` + `justifyContent: 'flex-end'` pair is what makes a
 * SHORT transcript sit above the composer instead of at the top. Do NOT reach for
 * `contentInsetAdjustmentBehavior` alongside it — it adds a header-sized inset that fights
 * `flexGrow`, so everything but the first row drops below the fold.
 *
 * **Keyboard avoidance is ours to do too.** SwiftUI floats the bottom-anchored stack above the
 * keyboard for free, and `adjustResize` used to do the same here, but `edgeToEdgeEnabled=true`
 * means the window is no longer resized for the IME — so a docked bar sits behind the keys. The
 * whole floating stack (fabs, queue strip, composer) is measured and lifted as one, the way
 * `TaskComposer.android` lifts itself. See `measureLift` for why it is measured rather than assumed.
 *
 * **The long-press menu is hand-rolled**, not `@expo/ui/community/menu`. That component is the
 * right answer for a single anchored dropdown (the composer's attach `+` uses it), but it mounts a
 * Jetpack Compose `Host` per trigger, and there is one trigger per bubble in a 40-message window.
 * It also drops leading icons on Android and swallows the plain tap that has to reach the
 * transcript's "bring the composer back" handler. A bottom action sheet is the Android idiom for
 * long-pressing a message anyway.
 *
 * **There is no glass.** Fabs, the queue strip and the composer are opaque Material tonal
 * surfaces with elevation. Opacity is doing real work on the fabs: they float over a scrolling
 * transcript, and it is what stops text garbling through them.
 */

const ADDED_GREEN = '#30D158'; // diffstat +N — reads on both schemes, unlike the darker #34C759
const REMOVED_RED = '#FF453A'; // diffstat -N
const WARN = '#FF9F0A'; // amber — a cut-off/errored reply (never the loud red we used to flash)
// The user's own bubble. iOS uses a translucent charcoal so the ambient field bleeds through;
// with nothing to bleed through, this is the Material tonal step that reads as "a card on the
// page" — the same pair `MarkdownView.android` paints its code cards with, so a reply's code
// block and the message above it belong to one ladder instead of two.
const BUBBLE = { light: '#E6E0E9', dark: '#2B2930' } as const;

// How much of a transcript we render. Every bubble expands into a lot of views, and a plain
// column builds all of them before first paint — so a long chat took seconds to open while a
// short one was instant. We render a window of the newest messages and grow it as the user
// scrolls back; the manual bottom anchor (see the header) keeps what's on screen from shifting.
const WINDOW_SIZE = 40;
const WINDOW_STEP = 50;
/** Grow the window once the user scrolls within this many points of the top. */
const LOAD_EARLIER_THRESHOLD = 600;

/** How far to slide a fab column past its edge when it hides on scroll — its own diameter plus the
 *  inset and a margin, so the whole circle clears the screen. */
const FAB_HIDE_OFFSET = FAB_DIAMETER + 64;
/** How much of the transcript's tail counts as "the end is in view" for the jump-to-newest fab.
 *  Deliberately far wider than the 48pt edge the composer returns on: the arrow only means "take me
 *  back to the newest message", so once the last section is on screen it has nothing left to offer,
 *  and a live control hovering over the final bubble is just something to fat-finger. */
const AT_END_SLACK = 220;
/** Within this many points of the end counts as "pinned": new content scrolls the view, and the
 *  composer comes back. Deliberately tight — auto-scrolling someone who is reading history is far
 *  worse than making them tap the arrow. */
const PINNED_SLACK = 48;
/** What the transcript reserves at its end before the floating stack has been measured — roughly a
 *  composer plus one fab. The real value replaces it on the first layout pass. */
const BOTTOM_RESERVE_MIN = 154;
/** Breathing room between the newest message and the top of the fab column, so the bubble clears it
 *  rather than sitting flush against it. */
const BOTTOM_RESERVE_GAP = 12;
/** Gap between the fab column and the composer in the floating bottom stack. Named because the
 *  transcript's end reserve has to add it back when summing the two measured halves. */
const BOTTOM_STACK_SPACING = 12;

/** The circular platter every chat FAB sits on, as `@expo/ui` modifiers.
 *
 *  This is the one export in the file that is not drawn by the twin: the Code screens hand it to
 *  an `@expo/ui` `Image` of their own, which reaches the shim on Android, and the shim reads
 *  `glassEffect` as a raised tonal surface. So the array stays exactly what iOS builds and the
 *  route keeps rendering what it renders today. `FabCircle` below is what the twin's own fabs use. */
export const fabGlass = (diameter: number = FAB_DIAMETER) => [
  frame({ width: diameter, height: diameter }),
  glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
];

/**
 * A two-line nav-bar title: the title, with a small muted subtitle beneath it.
 *
 * Identical to the iOS file, which already draws this in React Native — expo-router's
 * `headerTitle` render prop takes an RN element on both platforms, so there was nothing native to
 * replace. Kept here rather than shared because it renders, and the rule is that anything
 * producing pixels lives in a platform file.
 */
export function HeaderTitle({
  title,
  subtitle,
  scheme,
  compact = false,
}: {
  title: string;
  subtitle?: string | null;
  scheme: 'dark' | 'light';
  /** A lighter title for a secondary screen (e.g. a single worker) — smaller and less bold than
   *  the repo header, so drilling into a worker doesn't shout the way the top-level chat does. */
  compact?: boolean;
}) {
  const { width } = useWindowDimensions();
  return (
    <View style={[styles.headerTitle, { maxWidth: Math.max(100, width - 176) }]}>
      <Text
        numberOfLines={1}
        style={{
          fontSize: compact ? 14 : 17,
          fontWeight: compact ? '500' : '600',
          color: COLORS[scheme].foreground,
        }}>
        {title}
      </Text>
      {subtitle ? (
        <Text numberOfLines={1} style={styles.headerSubtitle}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

/** A bare `+` for the nav header. Opens the repo wheel (new coding session). */
export function HeaderNewTabButton({
  onPress,
  scheme,
}: {
  onPress: () => void;
  scheme: 'dark' | 'light';
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="New coding session"
      android_ripple={{ color: scheme === 'dark' ? '#FFFFFF22' : '#00000018', borderless: true }}
      style={styles.headerButton}>
      <SfIcon name="plus" size={20} color={ANDROID_ACCENT[scheme]} />
    </Pressable>
  );
}

/** A tappable hint shown on an empty transcript: an icon + label that prefills the composer with
 *  `prompt` (educates on what Lucid can do without committing an action).
 *
 *  `icon` is a plain string here rather than the iOS `SFSymbol` union: `SfIcon` takes SF names and
 *  maps them to lucide, and it warns rather than throws on one it doesn't know, so the closed union
 *  would only be a second place for the same list to go stale. */
export type Suggestion = { icon: string; label: string; prompt: string };

/** A read-only sheet that renders a message as fully selectable text, so any word or line can be
 *  dragged out with the system selection toolbar (Copy / Share / Select all). The long-press menu
 *  reserves the whole-bubble gesture, so this is how you grab just part of a reply.
 *
 *  A plain `<Text selectable>` is enough here. The iOS file uses a non-editable `TextInput`
 *  because `selectable` there only raises the callout and never highlights a range; Android's
 *  `TextView` gives real drag handles and the floating toolbar from `setTextIsSelectable`, which
 *  is exactly what `selectable` sets. */
function SelectTextSheet({
  visible,
  text,
  scheme,
  onClose,
  title = 'Select text',
}: {
  visible: boolean;
  text: string;
  scheme: 'dark' | 'light';
  onClose: () => void;
  title?: string;
}) {
  const c = COLORS[scheme];
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}>
      {/* The backdrop is a SIBLING of the dialog, not a wrapper around it. A Pressable wrapper
          claims the touch responder and swallows the inner ScrollView's pan, so the text would
          not scroll — the same trap `RoomDiagnostics.android` documents. */}
      <View style={styles.centerRoot}>
        <Pressable
          style={styles.backdropFill}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
        />
        <View style={[styles.dialog, { backgroundColor: SURFACES[scheme].card, maxHeight: '80%' }]}>
          <View style={styles.dialogHead}>
            <Text style={[styles.dialogTitle, { color: c.foreground }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={[styles.dialogAction, { color: ANDROID_ACCENT[scheme] }]}>Done</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.shrink} contentContainerStyle={styles.selectBody}>
            <Text selectable style={[styles.selectText, { color: c.foreground }]}>
              {text}
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Wrap a message in a long-press action sheet — Copy and Select Text always, plus Speak/Stop on a
 * Lucid reply. Empty → no menu, and the tap still reaches the transcript.
 *
 * A bottom sheet rather than a lift-and-blur context menu: UIKit gives iOS the lift, the backdrop
 * and the haptic for free, and Android has no equivalent worth faking. That also removes the iOS
 * file's `ContextMenu.Preview` problem entirely — there is no snapshot being scaled down, so a
 * long reply needs no bounded preview to keep it legible.
 *
 * "Speak & Diagnose" is deliberately absent. It captures the on-device Kokoro pipeline, and
 * `resolveTtsEngine` hands Android the platform voice instead (`expo-speech`), where
 * `speakAndDiagnose` already falls through to a plain `speakAloud`. An item that silently does
 * what the item above it does is worse than no item.
 */
function CopyContextMenu({
  text,
  speakText,
  onReply,
  scheme,
  onTap,
  fullWidth,
  children,
}: {
  text: string;
  speakText?: string;
  onReply?: () => void;
  scheme: 'dark' | 'light';
  /** The transcript's "bring the composer back" handler. Forwarded because this Pressable claims
   *  the touch responder for the bubble, so without it a tap on a message would do nothing. */
  onTap?: () => void;
  children: React.ReactNode;
  fullWidth?: boolean;
}) {
  const speaking = useAloudSpeaking();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [selecting, setSelecting] = React.useState(false);
  if (!text && !onReply) return <>{children}</>;

  const act = (fn: () => void) => {
    setMenuOpen(false);
    fn();
  };

  return (
    <>
      <Pressable style={fullWidth ? { alignSelf: 'stretch' } : undefined} onPress={onTap} onLongPress={() => setMenuOpen(true)} delayLongPress={350}>
        {children}
      </Pressable>
      <Modal
        visible={menuOpen}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setMenuOpen(false)}>
        <View style={styles.sheetRoot}>
          <Pressable
            style={styles.backdropFlex}
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() => setMenuOpen(false)}
          />
          <View style={[styles.sheet, { backgroundColor: SURFACES[scheme].card }]}>
            {/* Decoration: this is a Modal, not a gesture-driven sheet. It is still the shape an
                Android reader expects at the top of one. */}
            <View style={[styles.handle, { backgroundColor: SURFACES[scheme].outline }]} />
            {onReply && <SheetRow icon="arrowshape.turn.up.left" label="Reply" scheme={scheme}
              onPress={() => act(() => setTimeout(onReply, 200))} />}
            {text ? <SheetRow
              icon="doc.on.doc"
              label="Copy"
              scheme={scheme}
              onPress={() => act(() => void Clipboard.setStringAsync(text))}
            /> : null}
            {text ? <SheetRow
              icon="character.cursor.ibeam"
              label="Select Text"
              scheme={scheme}
              // Let the sheet finish dismissing before presenting the next Modal; two modals
              // swapping in the same frame drops the second one on Android too.
              onPress={() => act(() => setTimeout(() => setSelecting(true), 180))}
            /> : null}
            {speakText ? (
              speaking ? (
                <SheetRow
                  icon="stop.fill"
                  label="Stop"
                  scheme={scheme}
                  onPress={() => act(() => void stopAloud())}
                />
              ) : (
                <SheetRow
                  icon="speaker.wave.2.fill"
                  label="Speak"
                  scheme={scheme}
                  onPress={() => act(() => void speakAloud(speakText))}
                />
              )
            ) : null}
          </View>
        </View>
      </Modal>
      <SelectTextSheet
        visible={selecting}
        text={text}
        scheme={scheme}
        onClose={() => setSelecting(false)}
      />
    </>
  );
}

function SheetRow({
  icon,
  label,
  scheme,
  onPress,
}: {
  icon: string;
  label: string;
  scheme: 'dark' | 'light';
  onPress: () => void;
}) {
  const fg = COLORS[scheme].foreground;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      android_ripple={{ color: scheme === 'dark' ? '#FFFFFF1F' : '#0000000F' }}
      style={styles.sheetRow}>
      <SfIcon name={icon} size={20} color={fg} />
      <Text style={[styles.sheetLabel, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * A seam in the transcript rather than a turn: it marks where the thread ended (a workspace
 * switch) while the messages above stay readable. Without it the bubbles would imply a
 * continuity Lucid no longer has, since the resume handle is dropped on a switch even though
 * the transcript is kept.
 */
function NoticeRow({ text, onLayout }: { text: string; onLayout?: (event: LayoutChangeEvent) => void }) {
  return <Text style={styles.notice} onLayout={onLayout}>{text}</Text>;
}

/** Thumbnail size for the attached photos echoed inside a sent user bubble. */
const SENT_THUMB = 132;

// Memoized: a streamed token replaces only the streaming message's object, so every settled
// bubble keeps its `msg` identity and skips re-rendering. Without this each token re-rendered
// the whole transcript, and the cost grew with its length.
const UserBubble = React.memo(function UserBubble({
  text,
  images,
  scheme,
  onTap,
  handoff,
  attachmentMessage,
  replyId,
  replyToMessage,
  openReplySource,
  onLayout,
}: {
  onLayout?: (event: LayoutChangeEvent) => void;
  replyId?: string;
  replyToMessage?: (message: AskMessage, id: string) => void;
  openReplySource?: (source: ConversationSource) => void;
  attachmentMessage?: AskMessage;
  text: string;
  handoff?: AskMessage['agentHandoff'];
  images?: import('@/lib/videoTypes').AttachmentEcho[];
  scheme: 'dark' | 'light';
  onTap?: () => void;
}) {
  const onReply = attachmentMessage && replyId && replyToMessage
    ? () => replyToMessage(attachmentMessage, replyId) : undefined;
  const { width: windowWidth } = useWindowDimensions();
  // Shrink the thumbnails so the whole strip fits the content column instead of overflowing it.
  // Cap at SENT_THUMB for 1-2 photos; below that, split the available width evenly. 16pt gutter,
  // 6pt gaps.
  const thumbSize = images?.length
    ? Math.min(SENT_THUMB, Math.floor((windowWidth - 32 - (images.length - 1) * 6) / images.length))
    : SENT_THUMB;
  return (
    <View style={styles.leadingColumn} onLayout={onLayout}>
      {attachmentMessage?.replyTo && openReplySource ?
        <SentCodeReplyReference source={attachmentMessage.replyTo} onOpen={openReplySource} excerpt={attachmentMessage.codeReply?.excerpt} /> : null}
      {handoff ? <AgentIdentity handoff={handoff} requestId={attachmentMessage?.requestId} /> : null}
      {attachmentMessage?.attachments?.length ? <ChatAttachments messageId={attachmentMessage.id} attachments={attachmentMessage.attachments} requestId={attachmentMessage.attachmentRequestId ?? attachmentMessage.requestId} computerId={attachmentMessage.attachmentComputerId} dark={scheme === 'dark'} /> : null}
      {images && images.length > 0 ? (
        // Echo the photos the user attached, above their text — a leading-aligned strip so the
        // thumbnails hug the left edge like the bubble. Local file uris (already downscaled).
        <View style={styles.thumbRow}>
          {images.map((img) => (
            img.file ? <FileAttachment key={img.uri} attachment={img} size={thumbSize} /> : (
            <Pressable key={img.uri} disabled={!img.video} onPress={() => img.video && playVideo(img.video.uri)} accessible={!!img.video} accessibilityLabel={img.video ? "Play attached video" : undefined} accessibilityRole={img.video ? "button" : undefined}><RNImage
              key={img.uri}
              source={{ uri: img.uri }}
              resizeMode="cover"
              style={{ width: thumbSize, height: thumbSize, borderRadius: 14 }}
            />{img.video ? <Text style={{ color: scheme === 'dark' ? '#ddd' : '#333', fontSize: 12 }}>Play · {Math.ceil(img.video.duration)}s</Text> : null}</Pressable>
            )
          ))}
        </View>
      ) : null}
      {text || onReply ? (
        <CopyContextMenu onReply={onReply} text={text} scheme={scheme} onTap={onTap} fullWidth={!!handoff || attachmentMessage?.linkedAgentReply}>
          <View style={[styles.userBubble, { backgroundColor: BUBBLE[scheme] }, handoff && { gap: 6, borderWidth: 1, borderColor: '#C7A33E' }]}>
            {handoff || attachmentMessage?.linkedAgentReply ? <ExpandableAgentMessage key={attachmentMessage?.id} text={text} color={COLORS[scheme].foreground} />
              : <Text style={[styles.userText, { color: COLORS[scheme].foreground }]}>{text || 'Attachments'}</Text>}
          </View>
        </CopyContextMenu>
      ) : null}
    </View>
  );
});

/** Keep cached output readable while automatic reads recover missing frames.
 * Only a confirmed execution error gets warning styling. */
function TurnStatus({
  state,
  note,
  hasBody,
  elapsed,
  failure,
  scheme,
}: {
  state: AskMessage['state'];
  note?: string;
  hasBody: boolean;
  elapsed: number;
  failure?: AskMessage['failure'];
  scheme: 'dark' | 'light';
}) {
  const [details, setDetails] = React.useState(false);
  if (state === 'incomplete') {
    return <Text style={styles.statusText}>Waiting to sync messages…</Text>;
  }
  if (state === 'interrupted') {
    return (
      <View style={styles.inlineRow}>
        <WorkingGlyph />
        <Text style={[styles.statusText, styles.grow]}>Fetching messages…</Text>
        <ElapsedLabel secs={elapsed} />
      </View>
    );
  }
  const status = (
    <View style={styles.inlineRow}>
      <SfIcon name="exclamationmark.triangle.fill" size={13} color={WARN} />
      <Text style={styles.statusText}>{turnStatusText(state, note, hasBody)}</Text>
    </View>
  );
  if (state !== 'error' || !failure) return status;
  return (
    <View style={{ gap: 4 }}>
      {status}
      {failure.kind ? (
        <Text style={{ color: COLORS[scheme].foreground, fontSize: 13 }}>
          {providerErrorHint(failure.kind, failure.provider)}
        </Text>
      ) : null}
      {failure.detail ? (
        <>
          <Pressable onPress={() => setDetails(true)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
            <Text style={{ color: ANDROID_ACCENT[scheme], fontSize: 13, fontWeight: '600' }}>Details</Text>
          </Pressable>
          <SelectTextSheet visible={details} title="Error details" text={formatProviderErrorDetail(failure.detail)}
            scheme={scheme} onClose={() => setDetails(false)} />
        </>
      ) : null}
    </View>
  );
}

/** The live animated indicator that a turn is actively working — a Skia thinking-orb (jakubantalik's
 *  dotted "thought orb", ported to RN). The iOS file has to host it through `RNHostView` because
 *  the chat there is a SwiftUI tree and the orb is a plain RN `<Canvas>`; here the whole surface is
 *  React Native, so it mounts directly. `size` is the orb's tuned 20pt inline preset. Shared by the
 *  pre-first-token "Thinking…" line and the in-flight tool line so the motion never drops out
 *  mid-turn (#313). */
function WorkingGlyph({ size = 20, state = 'working', paused = false }: { size?: 64 | 20; state?: OrbState; paused?: boolean }) {
  const reduceMotion = useReducedMotion();
  return <ThinkingOrb state={state} size={size} theme="auto" paused={paused || reduceMotion} />;
}

/**
 * The one line a reply spends on its tools, pinned below the narration.
 *
 * Tool calls used to be spliced into the text at the offset they fired, which cut paragraphs in
 * half — the agent's bookkeeping interrupting its own sentence. Mid-turn only the tool in flight
 * is worth a line; once the turn settles, only the tally is. So: `Read…` while streaming,
 * `Read and 22 more tools used` after. The ordered record still exists in the Markdown export.
 */
function ToolLine({
  tools,
  working,
  elapsed,
}: {
  tools: ToolMark[];
  working: boolean;
  elapsed: number;
}) {
  if (!tools.length) return null;
  const line = (
    <Text style={styles.toolText} numberOfLines={2}>
      {toolLineLabel(tools, working)}
    </Text>
  );
  // While the turn is live, pair the tool line with the orb so a long, tool-heavy exploration
  // keeps moving on screen instead of sitting on a static `Read…` and reading as stuck (#313),
  // and tack on the elapsed timer so a slow turn shows it's still counting. Once the turn
  // settles, the tally stands alone.
  if (!working) return line;
  return (
    <View style={styles.inlineRow}>
      <WorkingGlyph size={20} state={orbStateForTurn(tools, false)} />
      <View style={styles.grow}>{line}</View>
      <ElapsedLabel secs={elapsed} />
    </View>
  );
}

/** The monospace `12s` counter pinned to the trailing edge of a live turn's thinking word / tool
 *  line. Deliberately faint — it's a background heartbeat that shouldn't pull the eye off the reply. */
function ElapsedLabel({ secs }: { secs: number }) {
  if (secs <= 0) return null;
  return <Text style={styles.elapsed}>{formatElapsed(secs)}</Text>;
}

/** Persisted execution duration, also available after reopening the conversation. */
function TotalElapsedLabel({ secs }: { secs: number }) {
  return <Text style={styles.totalElapsed}>{formatElapsed(secs)}</Text>;
}

/** A disclosure header — the chevron + label pair `WorkingLog` and `DiffBlock` share. */
function Disclosure({
  open,
  onPress,
  children,
}: {
  open: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.disclosure} hitSlop={6}>
      <SfIcon name={open ? 'chevron.down' : 'chevron.right'} size={12} color={MUTED} />
      {children}
    </Pressable>
  );
}

/** Keep the final reply concise; the saved working log is one tap away. */
function WorkingLog({ log, dark }: { log: string; dark: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <View style={styles.block}>
      <Disclosure open={open} onPress={() => setOpen(!open)}>
        <Text style={styles.disclosureLabel}>{open ? 'Hide working' : 'Show working'}</Text>
      </Disclosure>
      {open ? <MarkdownView content={log} dark={dark} breaks /> : null}
    </View>
  );
}

/** What a coding reply changed. The diff itself stays on the computer: it is unreadable at this
 *  width and was most of the chat's weight. */
function ChangeStat({ changes }: { changes: DiffChanges }) {
  return (
    <View style={[styles.block, { flexDirection: 'row', gap: 6 }]}>
      <Text style={[styles.diffStat, { color: ADDED_GREEN }]}>{`+${changes.added}`}</Text>
      <Text style={[styles.diffStat, { color: REMOVED_RED }]}>{`-${changes.removed}`}</Text>
    </View>
  );
}

function ApprovalCard({
  approval,
  dark,
}: {
  approval: NonNullable<AskMessage['approvals']>[number];
  dark: boolean;
}) {
  const [pending, setPending] = React.useState(false);
  const decide = async (decision: 'allow' | 'deny') => {
    if (pending) return;
    setPending(true);
    try {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Connect to Lucid to respond.');
      await client.permission(approval.requestId, approval.id, decision);
    } catch (error) {
      Alert.alert(
        'Permission not sent',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setPending(false);
    }
  };
  const color = dark ? '#FFFFFF' : '#000000';
  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Text style={{ color, fontWeight: '600' }}>{`Allow ${approval.toolName}?`}</Text>
      {approval.cwd ? <Text style={{ color }}>{approval.cwd}</Text> : null}
      <Text style={{ color, fontFamily: 'monospace', fontSize: 12 }}>
        {JSON.stringify(approval.toolInput ?? {}, null, 2)}
      </Text>
      <View style={{ flexDirection: 'row', gap: 24 }}>
        <Pressable
          accessibilityRole="button"
          disabled={pending}
          onPress={() => void decide('deny')}
          style={{ padding: 12 }}>
          <Text style={{ color }}>Deny</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={pending}
          onPress={() => void decide('allow')}
          style={{ padding: 12 }}>
          <Text style={{ color }}>Allow once</Text>
        </Pressable>
      </View>
    </View>
  );
}

const LucidBubble = React.memo(function LucidBubble({
  msg,
  scheme,
  dark,
  onResend,
  onReview,
  replyId,
  replyToMessage,
  onTap,
  aggregateRecovery = false,
}: {
  msg: AskMessage;
  scheme: 'dark' | 'light';
  dark: boolean;
  onResend?: (lucidId: string) => void;
  replyId?: string;
  replyToMessage?: (message: AskMessage, id: string) => void;
  onReview?: (requestId: string) => void;
  onTap?: () => void;
  aggregateRecovery?: boolean;
}) {
  const hasTools = !!msg.tools && msg.tools.length > 0;
  const hasBody = !!msg.text || hasTools || !!msg.approvals?.length || !!msg.artifacts?.length || !!msg.attachments?.length;
  const working = msg.state === 'streaming';
  const missingCodeReply = aggregateRecovery && isIncompleteReply(msg);
  // A turn that ended abnormally (connection dropped, cut off, or a real error) — its partial
  // content is rendered normally (markdown), followed by a calm TurnStatus line.
  const abnormal =
    msg.state === 'interrupted' || msg.state === 'incomplete' || msg.state === 'error';
  // Missing output is recovered by reads, never by replaying the prompt.
  // Keep explicit failure/review actions separate from connection recovery.
  const resendButton =
    msg.errorCode === 'interrupted_unknown' && msg.requestId && onReview ? (
      <Pressable accessibilityRole="button" onPress={() => onReview(msg.requestId!)} style={styles.resend}><Text style={[styles.resendLabel, { color: ANDROID_ACCENT[scheme] }]}>Review interrupted work</Text></Pressable>
    ) : canResendTurn(msg) && onResend ? (
      <Pressable
        onPress={() => onResend(msg.id)}
        accessibilityRole="button"
        android_ripple={{ color: dark ? '#FFFFFF1F' : '#0000000F' }}
        style={styles.resend}>
        <SfIcon name="arrow.clockwise" size={14} color={ANDROID_ACCENT[scheme]} />
        <Text style={[styles.resendLabel, { color: ANDROID_ACCENT[scheme] }]}>Resend</Text>
      </Pressable>
    ) : null;
  // Copy / Select Text should grab the prose reply, not the diff — a coding turn's diff was
  // drowning out the message you actually want to copy. Fall back to the diff only when there's no
  // prose (a pure code turn) so the menu still has something and doesn't bail out, taking Speak
  // with it. A no-change turn has diff === '', which is falsy → copyText stays empty and the menu
  // bails, same as a truly empty reply.
  const copyText = msg.text;
  // The provider retrying a failed request; the elapsed counter below re-renders this each second.
  const retrying = working ? retryLine(msg) : undefined;
  const jobWait = working && !msg.approvals?.length && !msg.compacting && !retrying ? msg.jobWait : undefined;
  const thinkingWord = useThinkingWord(working && !hasBody && !msg.compacting && !retrying && !jobWait);
  // Seconds this turn has been processing — shown beside the thinking word and the live tool line.
  const elapsed = useElapsedSeconds(!missingCodeReply && !jobWait && isActiveTurn(msg), msg);
  // Reveal the reply smoothly while it streams; settled bubbles show their full text at once.
  const revealed = useRevealedText(msg.text, working);
  const workingLog = workingLogText(msg.log, msg.text);
  const showConnectionNotice = useTurnConnectionNotice(msg, aggregateRecovery);
  const connectionStatus = missingCodeReply
    ? <Text style={styles.statusText}>Incomplete reply</Text>
    : showConnectionNotice
      ? <TurnStatus state={msg.state} note={msg.note} hasBody={hasBody} elapsed={elapsed} failure={msg.failure} scheme={scheme} />
      : <WorkingGlyph />;
  const jobStatus = jobWait ? (
    <View style={styles.inlineRow}>
      <WorkingGlyph state="searching" paused />
      <Text accessibilityLiveRegion="polite" style={[styles.thinking, styles.shrink]}>{jobWait}</Text>
    </View>
  ) : null;

  if (isQueuedTurn(msg)) return null;
  if (isPendingTurn(msg)) {
    if (!showConnectionNotice) return <View style={styles.inlineRow}><WorkingGlyph /></View>;
    return <Text style={styles.thinking}>{msg.note || (msg.state === 'sending' ? 'Sending…' : 'Waiting for computer…')}</Text>;
  }
  if (msg.state === 'cancelled' && !hasBody) {
    return <Text style={styles.stopped}>Stopped.</Text>;
  }
  // Interrupted / cut-off / errored before anything streamed → just the status line.
  if (abnormal && !hasBody) {
    return (
      <View style={styles.tightColumn}>
        {connectionStatus}
        {resendButton}
      </View>
    );
  }
  if (working && !hasBody) {
    return jobStatus ?? (
      <View style={styles.inlineRow}>
        <WorkingGlyph size={20} state={orbStateForTurn(msg.tools, false)} />
        <Text style={styles.thinking}>{msg.compacting ? 'Compacting context…' : retrying ?? `${thinkingWord}…`}</Text>
        <View style={styles.grow} />
        <ElapsedLabel secs={elapsed} />
      </View>
    );
  }

  return (
    <CopyContextMenu onReply={replyId && replyToMessage ? () => replyToMessage(msg, replyId) : undefined}
      text={copyText}
      speakText={msg.text || undefined}
      scheme={scheme}
      onTap={onTap}>
      <View style={[styles.leadingColumn, styles.replyPadding]}>
        {working
          ? msg.approvals?.map((approval) => (
              <ApprovalCard key={approval.id} approval={approval} dark={dark} />
            ))
          : null}
        {msg.freshStart ? (
          // The daemon couldn't resume the prior session and answered fresh — this reply has no
          // memory of earlier turns. Say so plainly rather than let the context loss be silent.
          <Text style={styles.warnNote}>
            ♻︎ Couldn’t resume the earlier thread — answered from a fresh start (no memory of earlier
            messages).
          </Text>
        ) : null}
        {msg.checkpointWarning ? <Text style={styles.warnNote}>{msg.checkpointWarning}</Text> : null}
        {msg.text ? <MarkdownView content={revealed} dark={dark} /> : null}
        {msg.attachments?.length ? <ChatAttachments messageId={msg.id} attachments={msg.attachments} requestId={msg.attachmentRequestId ?? msg.requestId} computerId={msg.attachmentComputerId} dark={dark} /> : null}
        {msg.artifacts?.length ? <ArtifactCards artifacts={msg.artifacts} dark={dark} /> : null}
        {!isActiveTurn(msg) ? (
          <ToolLine tools={msg.tools ?? []} working={false} elapsed={elapsed} />
        ) : null}
        {msg.changes ? (
          <>
            <Text style={[styles.outcome, { color: ANDROID_ACCENT[scheme] }]}>
              {turnOutcome(msg.mode, msg.branch)}
            </Text>
            <ChangeStat changes={msg.changes} />
          </>
        ) : null}
        {workingLog ? <WorkingLog log={workingLog} dark={dark} /> : null}
        {/* Keep live activity after all output, including expanded progress and diffs. */}
        {/* A plain reply (no tools) still streaming reads as `shaping` — a small orb so a talking
            turn keeps a heartbeat while the prose fills in, gone the instant it settles. */}
        {working && !jobStatus && !hasTools ? (
          <View style={styles.inlineRow}>
            <WorkingGlyph size={20} state="shaping" />
          </View>
        ) : null}
        {working && (jobStatus ?? (msg.compacting || retrying ? (
          <View style={styles.inlineRow}>
            <Text style={styles.thinking}>{msg.compacting ? 'Compacting context…' : retrying}</Text>
            <View style={styles.grow} />
            <ElapsedLabel secs={elapsed} />
          </View>
        ) : <ToolLine tools={msg.tools ?? []} working elapsed={elapsed} />))}
        {abnormal ? connectionStatus : null}
        {resendButton}
        {msg.state === 'cancelled' ? <Text style={styles.footnote}>Stopped</Text> : null}
        {/* Once the turn lands, the live counter's frozen final value becomes a faint footer — the
            timer earns its keep at the end by showing how long the reply took. */}
        {msg.state === 'done' && elapsed > 0 ? <TotalElapsedLabel secs={elapsed} /> : null}
      </View>
    </CopyContextMenu>
  );
});

/** Renders an <EmptyNote>. The action is a plain accent-colored line rather than a button: it sits
 *  in a reading block, and a filled chip here would compete with the suggestion pills below it for
 *  the eye when only one of them starts work. */
function EmptyNoteView({ note, scheme }: { note: EmptyNote; scheme: 'dark' | 'light' }) {
  return (
    <View style={styles.emptyNote}>
      <Text style={[styles.emptyTitle, { color: COLORS[scheme].foreground }]}>{note.title}</Text>
      <Text style={styles.emptyBody}>{note.body}</Text>
      {note.action ? (
        <Pressable onPress={note.action.onPress} accessibilityRole="button" hitSlop={6}>
          <Text style={[styles.emptyAction, { color: ANDROID_ACCENT[scheme] }]}>
            {note.action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Material tonal surface for the floating chat controls. */
function FabCircle({
  icon,
  color,
  scheme,
  label,
  onPress,
}: {
  icon: string;
  color: string;
  scheme: 'dark' | 'light';
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: scheme === 'dark' ? '#FFFFFF22' : '#00000018', borderless: false }}
      style={[styles.fab, { backgroundColor: SURFACES[scheme].cardRaised }]}>
      <SfIcon name={icon} size={FAB_ICON_SIZE} color={color} />
    </Pressable>
  );
}

/**
 * Silence a reply being read aloud, with one tap instead of long-pressing the bubble to reach the
 * menu's Stop.
 *
 * The speaker fab stays PUT for the whole voice session rather than appearing only mid-speech: a
 * button that pops in exactly when you need it is a moving target, and this one is worth being able
 * to hit without looking. Muted when there's nothing to silence — tapping then is a harmless no-op.
 * Outside a session the composer carries its own controls, so it only earns its space while
 * something is actually speaking.
 */
function SilenceFab({ scheme, voiceOpen }: { scheme: 'dark' | 'light'; voiceOpen: boolean }) {
  const speaking = useAloudSpeaking();
  if (!voiceOpen && !speaking) return null;
  return (
    <FabCircle
      icon="speaker.slash.fill"
      color={speaking ? ANDROID_ACCENT[scheme] : MUTED}
      scheme={scheme}
      label="Stop speaking"
      onPress={() => void stopAloud()}
    />
  );
}

/**
 * Jump back to the newest message (GH #116) — WITHOUT opening the keyboard, which is what a
 * transcript tap does.
 *
 * A full-size control in the left column. Unmounts once the end of the transcript
 * is in view (see AT_END_SLACK) rather than fading in place — the same self-gating the other two
 * fabs in this column do, and it keeps the column from reserving room for a control that has
 * nothing to offer.
 */
function JumpToNewestFab({
  scheme,
  endInView,
  onPress,
}: {
  scheme: 'dark' | 'light';
  endInView: boolean;
  onPress: () => void;
}) {
  if (endInView) return null;
  return (
    <FabCircle
      icon="arrow.down"
      color={ANDROID_ACCENT[scheme]}
      scheme={scheme}
      label="Jump to newest"
      onPress={onPress}
    />
  );
}

/**
 * The transcript + pinned composer, shared by both Lucid surfaces. The floating bottom stack is
 * absolutely positioned over the scroll content and the transcript reserves its measured height at
 * the end, so the newest message clears it. On an empty transcript, `suggestions` (if any) render
 * as Material chips that prefill the composer on tap.
 */
export function ChatSurface({
  draftKey,
  commandSessionId,
  commandContext,
  feature,
  provider,
  onContinueWith,
  supportsImages,
  messages,
  olderHistory,
  historyRefresh,
  codeReply,
  emptyHint,
  emptyNote,
  emptyTip,
  placeholder,
  onSubmit,
  onSteer,
  onSteerQueued,
  onResumeQueued,
  onStop,
  onChangeText,
  sending,
  onDropQueued,
  onResend,
  onReview,
  composerRef: externalComposerRef,
  scheme,
  dark,
  suggestions,
  fab,
  transcriptOverride,
  topInset = 0,
  bottomInset = 0,
  voice,
  readOnly = false,
  composerRole = 'chat',
  onReady,
}: {
  onReady?: () => void;
  supportsImages?: boolean;
  feature?: 'ask' | 'code';
  provider?: 'claude' | 'codex';
  /** Move this conversation to the other provider when its own can't take the turn. */
  onContinueWith?: (provider: 'claude' | 'codex') => void;
  draftKey?: string;
  commandSessionId?: string;
  commandContext?: import('@lucidity/shared').AgentCommandContext;
  messages: AskMessage[];
  olderHistory?: OlderHistory;
  historyRefresh?: ConversationRefresh;
  codeReply?: CodeMessageReply;
  emptyHint: string;
  /** Teaching note above `emptyHint` on an empty transcript. Absent → nothing to teach. */
  emptyNote?: EmptyNote;
  /** A centered mark and one bottom tip for an idle coding conversation. */
  emptyTip?: string;
  /** Required unless `readOnly` — there's no composer to place it in. */
  placeholder?: string;
  onSubmit?: (text: string, images?: ComposerImage[], later?: string, reply?: CodeReplyDraft) => void | false | Promise<void | false>;
  /** Send a queued message to the running turn instead of starting a later turn. */
  onSteer?: (text: string, expectedTurnId?: string) => Promise<void>;
  onSteerQueued?: (lucidId: string) => Promise<void>;
  onResumeQueued?: (lucidId: string) => Promise<void>;
  onStop?: () => void;
  /**
   * Render the transcript alone: no composer, no queue strip, no interrupt fabs (#326).
   *
   * The read-only transcript sheet uses this — voice is the input surface now, so the sheet
   * exists purely to be read. Everything above the composer (windowing, bubbles, copy menu,
   * tool lines) is composer-independent and works unchanged.
   */
  readOnly?: boolean;
  /** Fires on every composer text change so a surface can persist a per-session draft. */
  onChangeText?: (text: string) => void;
  sending: boolean;
  /** Drop a turn that hasn't been sent yet, from the queue strip (#317). */
  onDropQueued?: (lucidId: string) => Promise<void>;
  /** Voice-mode wiring, supplied only by the Ask Lucid pod (#290). Absent → text-only. */
  voice?: ComposerVoice;
  /** Re-send the prompt behind a settled cut-off/errored reply. Wired per-surface (the screen
   *  knows its session); absent → no Resend affordance. */
  onResend?: (lucidId: string) => void;
  onReview?: (requestId: string) => void;
  composerRef?: React.RefObject<LucidComposerHandle | null>;
  /** Which model/effort pair the composer's pill edits — `code` on the Code tab, `chat`
   *  (default) for Ask Lucid. */
  composerRole?: ModelRole;
  scheme: 'dark' | 'light';
  dark: boolean;
  suggestions?: Suggestion[];
  /** Session controls on the right: a row above the visible composer, or a column while the
   *  composer is tucked away. */
  fab?: React.ReactNode;
  /** When set it REPLACES the messages/suggestions block; the composer, fabs, keyboard, and
   *  bottom reserve are untouched. A replacement view rides in here so the worktree screen keeps the
   *  Code chrome. */
  transcriptOverride?: React.ReactNode;
  /** Height of the header the scroll extends *under*. Applied as top padding on the scroll
   *  CONTENT (not an outer view) so the first row clears the header while older rows scroll up
   *  beneath it. */
  topInset?: number;
  /**
   * Height the floating tab bar occupies above the bottom safe area. The transcript scrolls
   * *behind* the bar, and this lifts the composer + fab column to sit flush *above* it and
   * reserves the matching room under the newest message.
   *
   * Unlike iOS this is NOT zeroed while the keyboard is up: `measureLift` measures the stack's
   * real overlap with the keyboard, and it measures a stack that already carries this inset, so
   * the arithmetic absorbs it. Zeroing it here as well would double-count.
   */
  bottomInset?: number;
}) {
  const internalComposerRef = React.useRef<LucidComposerHandle>(null);
  const composerRef = externalComposerRef ?? internalComposerRef;
  const { editing, edit } = useQueuedMessageEditing({
    messages,
    draftKey: draftKey ?? (composerRole === 'chat' ? 'chat' : 'code'),
    cancel: onDropQueued,
    focus: () => composerRef.current?.focus({ atEnd: true }),
    voiceOpen: voice?.open,
  });
  const queue = useOutboxQueue({
    draftKey: draftKey ?? (composerRole === 'chat' ? 'chat' : 'code'),
    messages,
    drop: onDropQueued,
    edit,
    focus: () => composerRef.current?.focus({ atEnd: true }),
    voiceOpen: voice?.open,
  });

  // While scrolling up through history the full-width composer slides away so the transcript
  // gets the full page. It can never get stuck hidden: tapping anywhere in the transcript brings
  // it straight back (and opens the keyboard), and it also auto-returns whenever a settled scroll
  // is back at the latest message. The session fabs stay visible at all times.
  const [composerHidden, setComposerHidden] = React.useState(false);
  // The session fabs slide fully off their edge while the transcript is being actively scrolled,
  // and snap back the instant it settles. Keyed purely on scroll motion, not on being near the
  // bottom — so it can never get stuck hidden: any settle returns them.
  const [fabHidden, setFabHidden] = React.useState(false);
  // The floating bottom stack, measured rather than assumed, so the transcript can reserve exactly
  // what it covers and the newest message always clears the fab column. A fixed guess can't work:
  // the Ask pod floats one fab, the Code tab three, and the interrupt column comes and goes
  // mid-conversation.
  //
  // Measured as two parts, not one, because the composer slides away while hidden. Summing a
  // latched composer height keeps the reserve constant through a hide/show, instead of resizing
  // the transcript's content underneath an in-progress scroll.
  const [fabStackHeight, setFabStackHeight] = React.useState(FAB_DIAMETER);
  const [sessionFabsWidth, setSessionFabsWidth] = React.useState(FAB_DIAMETER);
  const [composerHeight, setComposerHeight] = React.useState(BOTTOM_RESERVE_MIN - FAB_DIAMETER);

  // With no composer or fabs docked there's nothing to reserve space for — keeping the 154pt
  // floor would leave a dead band under the last message in the read-only sheet.

  // Callers pass the chrome's own footprint, which is its height ABOVE the home indicator. On
  // iOS the SwiftUI Host reads UIKit's safe area and supplies the rest; the Android shim's Host
  // is a plain View and supplies nothing, and the scene's own inset is zeroed by the tab shell on
  // purpose. So the missing half is added here, once, rather than at each of the two routes that
  // mount this surface.
  const { safeAreaExtra } = useChromeInsets();
  const barExtra = bottomInset > 0 ? safeAreaExtra : 0;
  const bottomReserve = readOnly
    ? BOTTOM_RESERVE_GAP
    : Math.max(
        BOTTOM_RESERVE_MIN,
        fabStackHeight + composerHeight + BOTTOM_STACK_SPACING + BOTTOM_RESERVE_GAP
      ) +
      bottomInset +
      barExtra;

  // ---------------------------------------------------------------------------
  // keyboard
  // ---------------------------------------------------------------------------

  // Lift the bottom stack just enough to clear the keyboard.
  const [lift, setLift] = React.useState(0);
  const [keyboardUp, setKeyboardUp] = React.useState(() => Keyboard.isVisible());
  const stackRef = React.useRef<View>(null);

  /**
   * Measure the overlap rather than lifting by the keyboard's height.
   *
   * Two layouts have to come out right and they want opposite answers. Under edge-to-edge the
   * window is not resized for the IME, so the stack is behind the keys and the lift is the whole
   * keyboard; if anything ever does resize the window again (an OS or a flag change), the stack is
   * already clear and lifting would strand it a keyboard's height up the screen. Measuring settles
   * it either way, since a stack already above the keys measures no overlap.
   *
   * `y` is where the stack sits WITH the current lift applied, so the lift goes back on to get its
   * resting position — `bottomInset` deliberately does NOT, which is what leaves the composer flush
   * against the keys rather than a bar's height above them. Without adding the lift back, the
   * second measurement of a session (an emoji panel, a keyboard that changes height) would fight
   * the first. It is read through the updater rather than off a ref so it is React's own value.
   */
  const measureLift = React.useCallback((keyboardTop: number) => {
    stackRef.current?.measureInWindow((_x, y, _w, h) => {
      setLift((applied) => Math.max(0, y + h + applied - keyboardTop));
    });
  }, []);

  React.useEffect(() => {
    // Android has no `will` events, so this is `did` on both edges. The iOS file uses `will`
    // because they lead the animation and SwiftUI is easing the composer up in step.
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboardUp(true);
      measureLift(e.endCoordinates.screenY);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardUp(false);
      setLift(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measureLift]);

  // The keyboard can already be up when this mounts (coming back to a screen you left mid-draft),
  // and `keyboardDidShow` will not fire again for it. Layout is also the first moment there is a
  // frame to measure at all, and re-measuring as the composer grows costs nothing: the stack's
  // bottom edge is pinned, so the answer is the same one.
  const onStackLayout = React.useCallback(() => {
    const visible = Keyboard.isVisible();
    setKeyboardUp(visible);
    if (!visible) return;
    const metrics = Keyboard.metrics();
    if (metrics) measureLift(metrics.screenY);
  }, [measureLift]);

  // ---------------------------------------------------------------------------
  // transcript window + scrolling
  // ---------------------------------------------------------------------------

  // Only the newest `limit` messages are rendered; scrolling near the top grows the window.
  // Everything is already in memory, so growing it is instant — no spinner, no fetch.
  const codeTranscript = feature === 'code' && !transcriptOverride;
  const reduceMotion = useReducedMotion();
  const [limit, setLimit] = React.useState(WINDOW_SIZE);
  const growingRef = React.useRef(false);

  // The Code tab reuses this component across repos, so a session swap must re-window to the
  // newest messages. Resetting in an effect would first commit one oversized window (the old
  // limit against the new transcript) — the exact mount cost we're removing. Adjusting state
  // during render makes React re-run this function before it renders any children.
  const sessionKey = olderHistory?.scope ?? (feature === 'code' ? draftKey : messages[0]?.id) ?? '';
  const [windowedSession, setWindowedSession] = React.useState(sessionKey);
  const pinnedRef = React.useRef(true);
  // Drives the jump-to-newest fab: is the tail of the transcript on screen? Deliberately NOT
  // `composerHidden`, which a transcript tap clears while the user is still scrolled far up — the
  // arrow has to survive that. Starts true so a freshly mounted transcript doesn't flash it.
  const [endInView, setEndInView] = React.useState(true);
  if (windowedSession !== sessionKey) {
    setWindowedSession(sessionKey);
    setLimit(WINDOW_SIZE);
    growingRef.current = false;
    pinnedRef.current = true;
    // The new transcript opens at its end, so a stale "scrolled up" from the session you just
    // left would otherwise strand the jump-to-newest fab on screen until the next scroll.
    setEndInView(true);
  }

  const transcript = React.useMemo(
    () => perf.time('transcript.build', () => transcriptMessages(messages)),
    [messages]
  );
  // The stutter meter (#504), as on iOS.
  React.useEffect(() => {
    perf.set('chat.messages', messages.length);
    perf.set('chat.chars', messages.reduce((total, message) => total + message.text.length, 0));
  }, [messages]);
  React.useEffect(noteChatRender);
  React.useEffect(() => watchFrames(), []);
  const firstRow = React.useRef<{ id: string; y: number } | undefined>(undefined);
  const gapLayout = React.useRef<typeof firstRow.current>(undefined);
  const restored = React.useRef<typeof firstRow.current>(undefined);
  const gapRow = React.useMemo(() => historyGapRow(transcript, olderHistory?.boundary),
    [transcript, olderHistory?.boundary]);
  const [historyHead, setHistoryHead] = React.useState({
    session: sessionKey, id: transcript[0]?.id, gap: gapRow, anchor: undefined as typeof firstRow.current,
  });
  const firstId = transcript[0]?.id;
  let prepended = 0;
  if (historyHead.session !== sessionKey || historyHead.id !== firstId || historyHead.gap !== gapRow) {
    if (olderHistory && historyHead.session === sessionKey && historyHead.id) {
      prepended = Math.max(0, transcript.findIndex(row => row.id === historyHead.id));
      if (prepended) setLimit(n => n + prepended);
    }
    const gapMoved = historyHead.session === sessionKey && historyHead.gap !== gapRow &&
      historyHead.gap === gapLayout.current?.id;
    setHistoryHead({ session: sessionKey, id: firstId, gap: gapRow,
      anchor: gapMoved ? gapLayout.current : prepended ? firstRow.current : undefined });
  }
  const { shown, earlierCount } = useTranscriptRows(transcript, limit, sessionKey,
    codeTranscript && !pinnedRef.current);
  const gapLabel = gapRow && olderHistory ? historyGapLabel(olderHistory.status) : undefined;
  const { start: startHistoryDrag, stop: stopHistoryDrag, observe: observeHistory, showControl } =
    useHistoryScroll(transcriptOverride || gapRow ? undefined : olderHistory, shown.length === transcript.length);

  const scrollRef = React.useRef<ScrollView>(null);
  // The scroll callbacks must stay identity-stable, so they read live values off refs rather than
  // closing over them.
  const limitRef = React.useRef(limit);
  const totalRef = React.useRef(transcript.length);
  limitRef.current = shown.length;
  totalRef.current = transcript.length;
  const barDockedRef = React.useRef(bottomInset > 0);
  barDockedRef.current = bottomInset > 0;
  // The board reads top-down (status groups from the top), so a short board sits up top instead
  // of floating low, and nothing auto-scrolls it. Chat reads bottom-up.
  const anchorBottomRef = React.useRef(!transcriptOverride);
  anchorBottomRef.current = !transcriptOverride;

  const offsetRef = React.useRef(0);
  const windowAnchor = React.useRef<typeof firstRow.current>(undefined);
  /** Content height captured the moment the window grew, so the next layout can scroll by exactly
   *  what was inserted above and leave the rows under the finger where they were. */
  const grewAtRef = React.useRef<number | null>(null);
  const contentHeight = React.useRef(0);
  const viewportHeight = React.useRef(0);
  const layoutRow = (id: string, first: boolean) => {
    const anchor = windowAnchor.current ?? historyHead.anchor;
    if ((!olderHistory && !codeTranscript) || (!first && gapRow !== id && anchor?.id !== id)) return;
    return (event: LayoutChangeEvent) => {
      const { y } = event.nativeEvent.layout;
      if (first) firstRow.current = { id, y };
      if (gapRow === id) gapLayout.current = { id, y };
      if (anchor?.id !== id || restored.current === anchor) return;
      restored.current = anchor;
      if (windowAnchor.current === anchor) windowAnchor.current = undefined;
      if (!pinnedRef.current && y !== anchor.y)
        scrollRef.current?.scrollTo({ y: Math.max(0, offsetRef.current + y - anchor.y), animated: false });
    };
  };
  const scrollingRef = React.useRef(false);
  const idleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Never leave the bar hidden behind us. This surface can go away mid-scroll — a push from a fab,
  // a session switch, the wheel opening over it — and the settle that would have revealed the bar
  // never arrives.
  React.useEffect(() => {
    if (!bottomInset) return;
    return () => useTabBarStore.getState().setHidden(false);
  }, [bottomInset]);

  // Re-arm once the wider window is actually on screen. Latching until scroll-idle instead
  // would strand the loader whenever a batch is too short to push the offset back past the
  // threshold — the user would be sitting at the top with more history and no way to reveal it.
  React.useEffect(() => {
    growingRef.current = false;
  }, [limit]);

  React.useEffect(
    () => () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    },
    []
  );

  const setScrolling = React.useCallback((active: boolean) => {
    scrollingRef.current = active;
    setFabHidden(active);
    // The tab bar goes with them, the way iOS 26 minimizes a native one under a moving scroll
    // view. Only from a surface actually docked under the bar — the read-only transcript sheet is
    // presented over it and has no business moving it.
    if (barDockedRef.current) useTabBarStore.getState().setHidden(active);
    // The composer returns only right at the end, and only on a settled scroll.
    if (!active && pinnedRef.current) setComposerHidden(false);
  }, []);

  const onScroll = React.useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    offsetRef.current = contentOffset.y;
    viewportHeight.current = layoutMeasurement.height;
    observeHistory(contentOffset.y, contentSize.height, layoutMeasurement.height);
    const remaining = contentSize.height - layoutMeasurement.height - contentOffset.y;
    // Content can grow during a programmatic scroll. Only a reading gesture changes
    // whether future messages should follow it.
    if (!codeTranscript || scrollingRef.current) pinnedRef.current = remaining <= PINNED_SLACK;

    if (!pinnedRef.current && scrollingRef.current) setComposerHidden(true);

    // The arrow's band is far wider (AT_END_SLACK) and it goes on ANY scroll, so dragging into
    // the last section drops it there and then instead of leaving it hovering over the final
    // bubble. It only comes BACK while the user is actually scrolling: a settled scroll that
    // isn't near the end is also what mount looks like, and trusting that showed the arrow on a
    // transcript already at its end.
    if (remaining <= AT_END_SLACK) setEndInView(true);
    else if (scrollingRef.current) setEndInView(false);

    // Reveal older messages before the user reaches the very top, so the window grows beneath
    // the scroll rather than after it bottoms out against it. `grewAtRef` is what absorbs the
    // inserted height, so the rows under the finger stay put.
    if (
      contentOffset.y < LOAD_EARLIER_THRESHOLD &&
      !growingRef.current &&
      limitRef.current < totalRef.current
    ) {
      growingRef.current = true;
      if (codeTranscript && firstRow.current) windowAnchor.current = firstRow.current;
      else grewAtRef.current = contentSize.height;
      setLimit((n) => Math.min(Math.max(n, limitRef.current) + WINDOW_STEP, totalRef.current));
    }
  }, [codeTranscript, observeHistory]);

  /**
   * The manual replacement for SwiftUI's `defaultScrollAnchor('bottom')`.
   *
   * Two jobs, and they must not fight. When the window has just grown, older messages were
   * inserted ABOVE the viewport, so the offset is corrected by exactly the height that appeared
   * and nothing visible moves. Otherwise, content grew at the END (a streamed token, a new turn),
   * and the view follows it only if the user was already parked there.
   */
  const onContentSizeChange = React.useCallback((_w: number, h: number) => {
    onReady?.();
    const mounted = contentHeight.current > 0;
    contentHeight.current = h;
    observeHistory(offsetRef.current, h, viewportHeight.current);
    const grewFrom = grewAtRef.current;
    if (grewFrom != null) {
      grewAtRef.current = null;
      if (h > grewFrom) {
        scrollRef.current?.scrollTo({ y: offsetRef.current + (h - grewFrom), animated: false });
        return;
      }
    }
    if (anchorBottomRef.current && pinnedRef.current && (!codeTranscript || !scrollingRef.current))
      scrollRef.current?.scrollToEnd({ animated: codeTranscript && mounted && !reduceMotion });
  }, [codeTranscript, observeHistory, onReady, reduceMotion]);

  const scrollToBottom = React.useCallback(() => {
    pinnedRef.current = true;
    scrollRef.current?.scrollToEnd({ animated: !reduceMotion });
  }, [reduceMotion]);

  const onScrollBeginDrag = React.useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    startHistoryDrag(offsetRef.current);
    setScrolling(true);
  }, [setScrolling, startHistoryDrag]);

  // RN fires `onScrollEndDrag` and then, only if there is momentum, `onMomentumScrollBegin`. A
  // short timer is the standard way to tell "the finger lifted and that was that" from "the finger
  // lifted and it's still gliding" without guessing.
  const onScrollEndDrag = React.useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => { stopHistoryDrag(); setScrolling(false); }, 120);
  }, [setScrolling, stopHistoryDrag]);

  const onMomentumBegin = React.useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    setScrolling(true);
  }, [setScrolling]);

  const onMomentumEnd = React.useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    stopHistoryDrag();
    setScrolling(false);
  }, [setScrolling, stopHistoryDrag]);

  // Focusing the composer straight from the transcript tap handler races its own re-render: the
  // field is still behind `pointerEvents: 'none'` at that instant. So the tap records intent, and
  // we focus once the revealed props have actually reached the native view.
  const focusOnReveal = React.useRef(false);
  const replyId = (message: AskMessage) =>
    !readOnly && !editing && codeReply?.canSelect ? codeReplyMessageId(message, messages) : undefined;
  const replyUI = React.useRef({ codeReply, editing, composerHidden, voice });
  React.useLayoutEffect(() => { replyUI.current = { codeReply, editing, composerHidden, voice }; });
  const replyToMessage = React.useCallback((message: AskMessage, id: string) => {
    const current = replyUI.current;
    if (current.editing || current.codeReply?.scopeKey !== codeReply?.scopeKey || !current.codeReply?.select(message, id)) return;
    if (current.voice?.open) current.voice.onClose();
    if (current.composerHidden) {
      focusOnReveal.current = true;
      setComposerHidden(false);
    } else requestAnimationFrame(() => composerRef.current?.focus());
  }, [codeReply?.scopeKey, composerRef]);
  const openReplySource = React.useCallback((source: ConversationSource) => {
    if (replyUI.current.codeReply?.scopeKey === codeReply?.scopeKey) replyUI.current.codeReply?.open(source);
  }, [codeReply?.scopeKey]);

  React.useEffect(() => {
    if (composerHidden || !focusOnReveal.current) return;
    focusOnReveal.current = false;
    const raf = requestAnimationFrame(() => composerRef?.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [composerHidden, composerRef]);

  const voiceOpen = !!voice?.open;
  const voiceClose = voice?.onClose;
  const onTranscriptTap = React.useCallback(() => {
    // While a voice session is open this tap is the cancel gesture (#316) — the session has no
    // buttons, so tapping off the waveform is the only way out. Deliberately not also revealing
    // the composer/keyboard: you asked to leave voice, not to type.
    if (voiceOpen) {
      voiceClose?.();
      return;
    }
    focusOnReveal.current = true;
    setComposerHidden(false);
  }, [voiceOpen, voiceClose]);

  // ---------------------------------------------------------------------------
  // hide animations
  // ---------------------------------------------------------------------------

  // Two native-driver values, so the whole hide/show runs off the JS thread. `fabSlide` translates
  // each column past its own edge; `stackDrop` slides the composer down and drops the fab row with
  // it, which is the part a plain fade can't do — a faded-out composer would still hold the fab
  // column ~100pt up the screen with nothing under it.
  const [fabSlide] = React.useState(() => new Animated.Value(0));
  const [stackDrop] = React.useState(() => new Animated.Value(0));

  React.useEffect(() => {
    Animated.timing(fabSlide, {
      toValue: fabHidden ? 1 : 0,
      duration: 220,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    }).start();
  }, [fabHidden, fabSlide]);

  React.useEffect(() => {
    Animated.timing(stackDrop, {
      toValue: composerHidden ? 1 : 0,
      duration: 250,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    }).start();
  }, [composerHidden, stackDrop]);

  const dropDistance = composerHeight + BOTTOM_STACK_SPACING;
  const drop = stackDrop.interpolate({ inputRange: [0, 1], outputRange: [0, dropDistance] });
  const composerFade = stackDrop.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const slideLeft = fabSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -FAB_HIDE_OFFSET],
  });
  const slideRight = fabSlide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, sessionFabsWidth + 16],
  });

  // ---------------------------------------------------------------------------
  // layout
  // ---------------------------------------------------------------------------

  // On a wide canvas, inset the transcript and composer into a centered column rather than
  // letting text, diffs, and the input run the full width. 0 on a phone, so this is a no-op there.
  const { gutter } = useCodeColumn();
  const accent = ANDROID_ACCENT[scheme];

  const aggregateRecovery = feature === 'code';
  return (
    <View style={[styles.root, { backgroundColor: COLORS[scheme].background }]}>
      <ScrollView
        ref={scrollRef}
        style={styles.grow}
        contentContainerStyle={[
          styles.transcript,
          {
            paddingHorizontal: TRANSCRIPT_INSET + gutter,
            paddingTop: topInset + 16,
            // The keyboard's share of the reserve, on top of the floating stack's own (see
            // `bottomReserve`). SwiftUI insets its scroll view's safe area for the keyboard and
            // iOS gets this for free; under `edgeToEdgeEnabled` nothing does it here, so without
            // it the newest message sits behind the keys the moment the composer is focused.
            // Kept OUT of `bottomReserve` so that value stays a pure measurement of the stack.
            paddingBottom: lift,
            // A short chat sits above the composer the way every chat app does; the board reads
            // from the top. `contentInsetAdjustmentBehavior` must never join this — it fights
            // `flexGrow` and drops everything but the first row below the fold.
            justifyContent: transcriptOverride ? 'flex-start' : 'flex-end',
          },
        ]}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onLayout={e => {
          viewportHeight.current = e.nativeEvent.layout.height;
          observeHistory(offsetRef.current, contentHeight.current, viewportHeight.current);
        }}
        onScroll={onScroll}
        onContentSizeChange={onContentSizeChange}
        onScrollBeginDrag={onScrollBeginDrag}
        onScrollEndDrag={onScrollEndDrag}
        onMomentumScrollBegin={onMomentumBegin}
        onMomentumScrollEnd={onMomentumEnd}>
        {/* Without this the tap only lands on the bubbles themselves — the gaps between them and
            the tall reserved band below the last message (what the composer floats over) are
            transparent and swallow it. A Pressable over the whole column makes tapping *anywhere*
            in the transcript bring the composer back and open the keyboard. */}
        <Pressable onPress={onTranscriptTap} style={styles.column}>
          {!gapRow && showControl && olderHistory && olderHistory.status !== 'end' && !transcriptOverride ? (
            <Pressable accessibilityRole="button" disabled={olderHistory.status === 'loading'}
              onPress={olderHistory.load} style={{ alignSelf: 'center', minHeight: 48, justifyContent: 'center' }}>
              <Text style={{ color: COLORS[scheme].foreground }}>
                {olderHistory.status === 'error' ? 'Retry earlier messages' : olderHistory.status === 'loading' ? 'Loading earlier messages…' : 'Earlier messages'}
              </Text>
            </Pressable>
          ) : null}
          {transcriptOverride ? (
            transcriptOverride
          ) : messages.length === 0 ? emptyTip ? null : (
            <View style={styles.emptyStack}>
              {emptyNote ? <EmptyNoteView note={emptyNote} scheme={scheme} /> : null}
              {suggestions && suggestions.length > 0 ? (
                // Educate on an empty transcript: an intro line + tappable chips that prefill the
                // composer (never auto-send), left-aligned as a menu of examples.
                <View style={[styles.suggestions, { paddingTop: emptyNote ? 0 : 24 }]}>
                  <Text style={styles.emptyHint}>{emptyHint}</Text>
                  {suggestions.map((s) => (
                    <Pressable
                      key={s.label}
                      onPress={() => composerRef?.current?.setText(s.prompt)}
                      accessibilityRole="button"
                      android_ripple={{ color: dark ? '#FFFFFF1F' : '#0000000F' }}
                      style={[styles.chip, { backgroundColor: SURFACES[scheme].card }]}>
                      <SfIcon name={s.icon} size={15} color={accent} />
                      {/* One line always — keeps every chip a tidy single-row capsule. */}
                      <Text
                        numberOfLines={1}
                        style={[styles.chipLabel, { color: COLORS[scheme].foreground }]}>
                        {s.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : emptyHint ? (
                <Text style={styles.emptyCentered}>{emptyHint}</Text>
              ) : null}
            </View>
          ) : (
            shown.flatMap((m, index) => {
              const onLayout = layoutRow(m.id, index === 0);
              const bubbleLayout = codeTranscript ? undefined : onLayout;
              const bubble = m.role === 'notice' ? (
                <NoticeRow key={m.id} text={m.text} onLayout={bubbleLayout} />
              ) : m.role === 'user' || m.linkedAgentReply ? (
                <UserBubble
                  attachmentMessage={m}
                  key={m.id}
                  onLayout={bubbleLayout}
                  text={m.text}
                  handoff={m.agentHandoff}
                  images={m.images}
                  scheme={scheme}
                  onTap={onTranscriptTap}
                  replyId={replyId(m)} replyToMessage={replyToMessage} openReplySource={codeReply ? openReplySource : undefined}
                />
              ) : (
                <View key={m.id} style={{ gap: 12 }} onLayout={bubbleLayout}>
                  <LucidBubble
                    msg={m}
                    scheme={scheme}
                    dark={dark}
                    onResend={onResend} onReview={onReview}
                    onTap={onTranscriptTap}
                    replyId={replyId(m)} replyToMessage={replyToMessage}
                    aggregateRecovery={aggregateRecovery}
                  />
                  {m.progress && m.requestId ? <ProgressNotice progress={m.progress} requestId={m.requestId}
                    active={isActiveTurn(m)} readOnly={readOnly} dark={dark} /> : null}
                </View>
              );
              const row = codeTranscript ? (
                <Reanimated.View key={m.id} onLayout={onLayout}
                  entering={index < earlierCount && !reduceMotion ? FadeIn.duration(180) : undefined}>
                  {bubble}
                </Reanimated.View>
              ) : bubble;
              return m.id === gapRow && gapLabel && olderHistory ? [
                <Pressable key="history-gap" accessibilityRole="button" onPress={olderHistory.load}
                  disabled={olderHistory.status === 'loading'}
                  style={{ alignSelf: 'center', minHeight: 48, justifyContent: 'center' }}>
                  <Text style={{ color: COLORS[scheme].foreground }}>{gapLabel}</Text>
                </Pressable>,
                row,
              ] : [row];
            })
          )}
          {aggregateRecovery && !transcriptOverride && messages.some(isIncompleteReply) ? (
            <CodeHistoryRecovery refresh={historyRefresh} olderHistory={olderHistory} rows={transcript} scheme={scheme} />
          ) : null}
          {/* Reserves the room the composer + fabs float over — their measured height, so the
              newest message clears the fab column instead of hiding behind it. */}
          <View style={{ height: bottomReserve }} />
        </Pressable>
      </ScrollView>

      {messages.length === 0 && !transcriptOverride && emptyTip && !keyboardUp ? (
        <CodeEmptyState tip={emptyTip} scheme={scheme} topInset={topInset} gutter={gutter}
          bottomInset={bottomReserve + lift + 12} />
      ) : null}
      {readOnly ? null : (
        <View style={styles.stackAnchor} pointerEvents="box-none">
          <View
            ref={stackRef}
            onLayout={onStackLayout}
            pointerEvents="box-none"
            style={{
              marginBottom: bottomInset + barExtra + lift,
              paddingHorizontal: gutter,
              gap: BOTTOM_STACK_SPACING,
            }}>
            {/* One row, three slots — silence left, stop-the-reply centre, session fabs right — so
                they hide together and are measured together. Bottom-aligned: the stacks are
                different heights, and what has to line up is their lowest circle, not their tops. */}
            <Animated.View
              pointerEvents="box-none"
              style={[styles.fabRow, { transform: [{ translateY: drop }] }]}
              onLayout={(e) => {
                const h = e.nativeEvent.layout.height;
                setFabStackHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev));
              }}>
              {/* Silence on the left, sliding off the LEFT edge when the transcript scrolls —
                  mirror of the session column's exit, so neither crosses the other on its way out. */}
              <Animated.View
                pointerEvents={fabHidden ? 'none' : 'box-none'}
                style={[styles.fabColumn, { transform: [{ translateX: slideLeft }] }]}>
                <SilenceFab scheme={scheme} voiceOpen={voiceOpen} />
                {/* Chat only. The board is top-anchored and has no "newest" to jump to. */}
                {transcriptOverride ? null : (
                  <JumpToNewestFab scheme={scheme} endInView={endInView} onPress={scrollToBottom} />
                )}
              </Animated.View>
              <View style={styles.grow} pointerEvents="none" />
              <Animated.View
                pointerEvents={fabHidden ? 'none' : 'box-none'}
                onLayout={(e) => {
                  const width = e.nativeEvent.layout.width;
                  setSessionFabsWidth((w) => (Math.abs(w - width) > 1 ? width : w));
                }}
                style={[
                  styles.fabColumnTrailing,
                  !composerHidden && styles.fabInline,
                  { transform: [{ translateX: slideRight }] },
                ]}>
                {fab}
              </Animated.View>
            </Animated.View>

            {/* The real composer stays mounted (drafts survive) but slides down + fades while
                scrolling history. `pointerEvents` is what stops a hidden composer invisibly
                taking a touch; the drop is what keeps the fab row from hanging in mid-air above
                it, since a transform alone leaves the layout slot behind. */}
            <Animated.View
              pointerEvents={composerHidden ? 'none' : 'box-none'}
              style={{
                // The iOS composer carries `padding({ leading: 8, trailing: 8, bottom: 6 })`
                // outside its glass; here it is the wrapper's, so the card itself stays a plain
                // stretched surface. The 6 at the bottom is inside the measured stack, which is
                // what leaves the composer sitting just clear of the keys rather than flush on
                // them once `measureLift` has run.
                marginHorizontal: 8,
                marginBottom: 6,
                transform: [{ translateY: drop }],
                opacity: composerFade,
              }}
              onLayout={(e) => {
                // Only latched while visible — letting a hidden measurement through would shrink
                // the transcript's content height partway through the very scroll that hid it.
                const h = e.nativeEvent.layout.height;
                if (composerHidden || h < 1) return;
                setComposerHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev));
              }}>
              {/* Send queues follow-ups; the composer has a separate Stop control. */}
              <QueueStrip
                messages={queue.messages}
                scheme={scheme}
                onDrop={queue.onDrop}
                onEdit={queue.onEdit}
                onRetry={queue.onRetry}
                onSteer={onSteerQueued}
                onResume={onResumeQueued}
              />
              {codeReply?.draft ? <CodeReplyDraftPreview reply={codeReply} /> : null}
              <LucidComposer
                ref={composerRef}
                disabled={editing}
                placeholder={placeholder ?? ''}
                validateReply={codeReply?.prepare}
                onSubmit={(text, images, later) => onSubmit?.(text, images, later, codeReply?.prepare(text))}
                steerTurnId={stoppableTurn(messages)?.requestId}
                onSteer={onSteer && (async (text, expectedTurnId) => {
                  if (codeReply?.prepare(text)) throw new Error('Use Send to queue your tagged reply.');
                  await onSteer(text, expectedTurnId);
                })}
                onStop={sending ? onStop : undefined}
                onChangeText={onChangeText}
                voice={voice}
                role={composerRole}
                feature={feature}
                draftKey={draftKey}
                draftScope={codeReply?.scopeKey}
                commandSessionId={commandSessionId}
                commandContext={commandContext}
                provider={provider}
                onContinueWith={onContinueWith}
                supportsImages={supportsImages}
              />
            </Animated.View>
          </View>
        </View>
      )}
    </View>
  );
}

export function CloneRepoSheet({
  visible,
  onClose,
  cloneRepo,
  colors,
  scheme,
}: {
  visible: boolean;
  onClose: () => void;
  cloneRepo: (
    url: string,
    h: {
      onProgress: (t: string) => void;
      onDone: (id: string) => void;
      onError: (m: string) => void;
    }
  ) => void;
  colors: { card: string; border: string };
  scheme: 'dark' | 'light';
}) {
  const [url, setUrl] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [error, setError] = React.useState('');
  const fg = COLORS[scheme].foreground;
  const accent = ANDROID_ACCENT[scheme];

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
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}>
      <View style={styles.centerRoot}>
        <Pressable
          style={styles.backdropFill}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={busy ? undefined : close}
        />
        <View style={[styles.dialog, { backgroundColor: colors.card, gap: 12, padding: 18 }]}>
          <Text style={[styles.dialogTitle, { color: fg }]}>Clone a repo</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            editable={!busy}
            placeholder="https://github.com/owner/repo.git"
            placeholderTextColor={MUTED}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            cursorColor={accent}
            selectionColor={accent}
            onSubmitEditing={start}
            style={[styles.urlField, { color: fg, borderColor: colors.border }]}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {busy && progress ? (
            <Text numberOfLines={4} style={styles.progress}>
              {progress.trim()}
            </Text>
          ) : null}
          <View style={styles.dialogActions}>
            {busy ? <ActivityIndicator size="small" color={MUTED} /> : null}
            <Pressable onPress={close} disabled={busy} hitSlop={8}>
              <Text style={[styles.dialogAction, { color: busy ? MUTED : accent }]}>Cancel</Text>
            </Pressable>
            <Pressable onPress={start} disabled={busy || !url.trim()} hitSlop={8}>
              <Text
                style={[
                  styles.dialogAction,
                  styles.semibold,
                  { color: busy || !url.trim() ? MUTED : accent },
                ]}>
                Clone
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  grow: { flex: 1 },
  headerTitle: { alignItems: 'center' },
  headerSubtitle: { fontSize: 11, color: MUTED, marginTop: 1 },
  headerButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },

  transcript: { flexGrow: 1 },
  column: { alignSelf: 'stretch', gap: 12 },
  leadingColumn: { alignSelf: 'stretch', alignItems: 'flex-start', gap: 6 },
  tightColumn: { alignSelf: 'stretch', alignItems: 'flex-start', gap: 2 },
  block: { alignSelf: 'stretch', gap: 6 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  thumbRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },

  userBubble: { paddingHorizontal: 15, paddingVertical: 12, borderRadius: 20 },
  replyPadding: { paddingVertical: 3 },
  userText: { fontSize: 16 },
  notice: {
    alignSelf: 'stretch',
    textAlign: 'center',
    color: MUTED,
    fontSize: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
  },

  statusText: { flex: 1, color: MUTED, fontSize: 13 },
  warnNote: { color: WARN, fontSize: 12 },
  stopped: { color: MUTED, fontSize: 15 },
  thinking: { color: MUTED, fontSize: 15 },
  footnote: { color: MUTED, fontSize: 12 },
  outcome: { fontSize: 12 },
  toolText: { color: MUTED, fontSize: 12, fontFamily: 'monospace' },
  elapsed: { color: MUTED, fontSize: 12, fontFamily: 'monospace', opacity: 0.3 },
  totalElapsed: {
    alignSelf: 'flex-end',
    color: MUTED,
    fontSize: 11,
    fontFamily: 'monospace',
    opacity: 0.28,
  },
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  disclosureLabel: { color: MUTED, fontSize: 12 },
  diffStat: { fontSize: 13, fontFamily: 'monospace' },
  resend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
    overflow: 'hidden',
  },
  resendLabel: { fontSize: 13, fontWeight: '500' },

  emptyStack: { alignSelf: 'stretch', gap: 14 },
  emptyNote: { alignSelf: 'stretch', gap: 5, paddingTop: 24, paddingHorizontal: 6 },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptyBody: { color: MUTED, fontSize: 13 },
  emptyAction: { fontSize: 13, paddingTop: 3 },
  emptyHint: { color: MUTED, fontSize: 14, paddingLeft: 6, paddingBottom: 6 },
  emptyCentered: {
    alignSelf: 'stretch',
    textAlign: 'center',
    color: MUTED,
    fontSize: 16,
    paddingVertical: 80,
    paddingHorizontal: 24,
  },
  suggestions: { alignSelf: 'stretch', alignItems: 'flex-start', gap: 9, paddingBottom: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    overflow: 'hidden',
  },
  chipLabel: { fontSize: 13 },

  stackAnchor: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fabRow: { flexDirection: 'row', alignItems: 'flex-end' },
  fabColumn: { alignItems: 'flex-start', gap: 12, paddingLeft: 16 },
  fabColumnTrailing: { alignItems: 'flex-end', gap: 12, paddingRight: 16 },
  fabInline: { flexDirection: 'row', alignItems: 'center' },
  fab: {
    width: FAB_DIAMETER,
    height: FAB_DIAMETER,
    borderRadius: FAB_DIAMETER / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    overflow: 'hidden',
  },
  centerRoot: { flex: 1, justifyContent: 'center', padding: 22 },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  /** Fills the whole modal window, so a tap anywhere outside the centred dialog dismisses it. */
  backdropFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  /** The bottom-sheet form: the backdrop takes everything above the sheet. */
  backdropFlex: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 8,
    paddingBottom: 20,
    elevation: 8,
  },
  handle: {
    width: 32,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 8,
    opacity: 0.6,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 24,
    paddingVertical: 14,
  },
  sheetLabel: { fontSize: 16 },
  dialog: { borderRadius: 24, elevation: 8 },
  dialogHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
  },
  dialogTitle: { fontSize: 17, fontWeight: '600' },
  dialogAction: { fontSize: 16 },
  dialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 18,
    marginTop: 2,
  },
  semibold: { fontWeight: '600' },
  shrink: { flexShrink: 1 },
  selectBody: { paddingHorizontal: 18, paddingBottom: 20 },
  selectText: { fontSize: 16, lineHeight: 23 },
  urlField: {
    fontSize: 15,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  error: { color: '#FF6B6B', fontSize: 13 },
  progress: { color: MUTED, fontSize: 12, fontFamily: 'monospace' },
});
