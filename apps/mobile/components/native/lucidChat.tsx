import { historyGapLabel, historyGapRow } from '@/lib/historyGap';
import { useTranscriptRows } from '@/components/code/use-transcript-rows';
import { useReducedMotion } from 'react-native-reanimated';
import { useHistoryScroll } from '@/components/code/use-history-scroll';
import type { OlderHistory } from '@/lib/historyPages';
import { CodeTaskLinkContext, codeTaskLink } from '@/lib/codeTaskLinks';
import { codeTaskLinks } from '../../modules/composer-keyboard';
import { CodeReplyDraftPreview, SentCodeReplyReference } from '@/components/code/CodeReplyReference';
import { codeReplyMessageId, quoteCodeSelection, type CodeReplyDraft } from '@/lib/codeMessageReply';
import { CodeSelectableText, CodeSelectionContext, shouldSelectCodeText } from './CodeSelectableText';
import { CodeAgentBubble, CodeAgentCard } from './CodeAgentCard';
import { agentCardContent, visibleCodeAgentMessages } from '@/lib/agentMessagePresentation';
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
import { useIsLargeScreen } from '@/lib/responsive';
import { useChatStopStore } from '@/stores/chatStopStore';
import { playVideo } from '@/lib/playVideo';
import { retryLine } from '@/lib/retryStatus';
import { ArtifactCards } from '@/components/code/artifact-cards';
import type { DiffChanges } from '@/lib/diffChanges';
import { noteChatRender, perf } from '@/lib/perfMeter';
import { watchFrames } from '@/lib/perfMonitor';
import { useDockedKeyboard } from '@/hooks/useDockedKeyboard';
import { useQueuedMessageEditing } from '@/hooks/useQueuedMessageEditing';
import { useOutboxQueue } from '@/hooks/useOutboxQueue';
import { activityAfterLinkedReports, canResendTurn, isActiveTurn, isPendingTurn, isQueuedTurn, stoppableTurn, transcriptMessages } from '@/lib/chat-transcript';
import { QueueStrip } from '@/components/native/queued-messages';
import { DecisionDetails, DecisionDock, DecisionProvider, DecisionSummary, useDecisionComposer } from '@/components/native/decisions';
import { readyToSend } from '@/lib/readyToSend';
import * as React from 'react';
import {
  View,
  Text,
  Platform,
  Pressable,
  ActivityIndicator,
  Modal,
  TextInput,
  ScrollView as RNScrollView,
  useWindowDimensions,
  Alert,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { speakAloud, speakAndDiagnose, stopAloud, useAloudSpeaking } from '@/lib/voice/tts/speaker';
import {
  Host,
  ZStack,
  VStack,
  LazyVStack,
  HStack,
  ScrollView,
  Image,
  Button,
  ContextMenu,
  Rectangle,
  RNHostView,
  Spacer,
  Text as UIText,
  useNativeState,
  withAnimation,
  type ScrollGeometry,
  type ScrollPhase,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  foregroundStyle,
  strokeBorder,
  font,
  buttonStyle,
  glassEffect,
  scrollDismissesKeyboard,
  defaultScrollAnchor,
  defaultScrollAnchorForRole,
  scrollTargetLayout,
  scrollPosition,
  id,
  shapes,
  contentShape,
  onTapGesture,
  onScrollPhaseChange,
  useScrollGeometryChange,
  onGeometryChange,
  onAppear,
  offset,
  opacity,
  animation,
  Animation,
  disabled,
  lineLimit,
  controlSize,
  clipShape,
  resizable,
  aspectRatio,
  accessibilityElement,
  accessibilityHidden,
  accessibilityLabel,
  accessibilityIdentifier,
} from '@/lib/ui/modifiers';
import { MarkdownView } from '@/components/native/MarkdownView';
import {
  ACCENT,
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
import { ThinkingOrb, type OrbState } from '@/components/native/thinking-orb';
import {
  LucidComposer,
  type LucidComposerHandle,
  type ComposerVoice,
} from '@/components/native/LucidComposer';
import type { ModelRole } from '@/stores/daemonConfigStore';
import { useTabBarStore } from '@/stores/tabBarStore';
import { COLORS } from '@/lib/theme';
import { getSharedRoomClient } from '@/lib/roomClient';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { ShellCommandsView } from '@/hooks/useShellCommands';
import { ShellCommandResults } from './ShellCommandResults';
import { workingLogText } from '@/lib/workingLog';
import type { ComposerImage } from '@/lib/imageAttachments';
import { scheduleOnUI } from 'react-native-worklets';

// The platform-neutral half of this surface, shared verbatim with `lucidChat.android.tsx` — see
// that module's header for why it is a third file rather than one platform importing the other.
export * from './lucidChatShared';

// Shared building blocks for the two Lucid surfaces — the Lucid pod (general chat)
// and the Code tab (repo coding). Kept in one place so bubbles, the thinking
// animation, the clone sheet, and the transcript+composer stack stay identical
// across both screens.

const ADDED_GREEN = '#30D158'; // diffstat +N — reads on both schemes, unlike the darker #34C759
const REMOVED_RED = '#FF453A'; // diffstat -N
const WARN = '#FF9F0A'; // amber — a cut-off/errored reply (never the loud red we used to flash)
const BUBBLE_FG = { light: '#1C1C1E', dark: '#FFFFFF' } as const;

const fullWidthLeading = frame({ maxWidth: Infinity, alignment: 'leading' });

// How much of a transcript we render. Every bubble expands into 10-40 native SwiftUI views, and
// a plain VStack builds all of them before first paint — so a long chat took seconds to open
// while a short one was instant. We render a window of the newest messages and grow it as the
// user scrolls back. The Code transcript gives SwiftUI stable lazy row targets
// so inserting a page leaves the existing reading position where it was.
const WINDOW_SIZE = 40;
const WINDOW_STEP = 50;
/** Grow the window once the user scrolls within this many points of the top. */
const LOAD_EARLIER_THRESHOLD = 600;

/** How far to slide the session-fab column past the right edge when it hides on scroll — its own
 *  diameter plus the trailing inset and a margin, so the whole glass circle clears the screen.
 *  A translate (never an opacity/scale fade) is deliberate: opacity/scaleEffect on a SwiftUI Menu
 *  misaligns its tap region, which is what dropped taps through in the reverted first attempt. */
const FAB_HIDE_OFFSET = FAB_DIAMETER + 64;
/** How much of the transcript's tail counts as "the end is in view" for the jump-to-newest fab.
 *  Deliberately far wider than the 48pt edge the composer returns on: the arrow only means "take me
 *  back to the newest message", so once the last section is on screen it has nothing left to offer,
 *  and a live control hovering over the final bubble is just something to fat-finger. */
const AT_END_SLACK = 220;
const FOLLOW_END_SLACK = 48;
/** What the transcript reserves at its end before the floating stack has been measured — roughly a
 *  composer plus one fab. The real value replaces it on the first layout pass. */
const BOTTOM_RESERVE_MIN = 154;
/** Breathing room between the newest message and the top of the fab column, so the bubble clears it
 *  rather than sitting flush against it. */
const BOTTOM_RESERVE_GAP = 12;
/** Gap between the fab column and the composer in the floating bottom stack. Named because the
 *  transcript's end reserve has to add it back when summing the two measured halves. */
const BOTTOM_STACK_SPACING = 12;
/** Native glass supplies the chat FAB surface without a second backing fill. */
export const fabGlass = (diameter: number = FAB_DIAMETER) => [
  frame({ width: diameter, height: diameter }),
  glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
];

function CodeTranscriptRow({ rowId, fade, children }: React.PropsWithChildren<{ rowId: string; fade: boolean }>) {
  const [visible, setVisible] = React.useState(!fade);
  return <VStack alignment="leading" modifiers={[
    fullWidthLeading, id(rowId), opacity(visible ? 1 : 0),
    animation(Animation.easeInOut({ duration: 0.18 }), visible),
    onAppear(() => setVisible(true)),
  ]}>{children}</VStack>;
}

/** Scroll targets for the true tail and the leading edge of the legacy transcript. */
const BOTTOM_ID = 'transcript-bottom';
const TOP_ID = 'transcript-top';

/**
 * A two-line nav-bar title: the title, with a small muted subtitle beneath it.
 *
 * iOS 26 has a native `UINavigationItem.subtitle`, but `react-native-screens` doesn't bridge it
 * (its only `subtitle` is for `UIMenu` rows), and `@expo/ui` exposes no navigation modifiers. So
 * we hand this to expo-router's `headerTitle` render prop, which becomes the bar's `titleView` —
 * the documented path. Its one cost: a custom title element opts out of the push/pop title
 * animation, which these tab-root screens never trigger.
 *
 * `headerTitleStyle` no longer applies once a custom element is used, hence the explicit sizes:
 * 17pt semibold is the standard iOS nav title, and the subtitle sits a hair under it.
 *
 * Keep this inert. `RNSScreenStack` intercepts every touch inside the navigation bar's frame and
 * routes it through `RNSScreenStackHeaderConfig.hitTest`, which walks only the `Left` and `Right`
 * subviews — a custom title view is never hit-tested, so a control placed here renders correctly
 * and silently ignores taps. Interactive header affordances belong in `headerLeft`/`headerRight`,
 * or off the bar entirely (the Code tab's workspace switcher lives in its session menu).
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
    <View style={{ alignItems: 'center', maxWidth: Math.max(100, width - 176) }}>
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
        <Text numberOfLines={1} style={{ fontSize: 11, color: MUTED, marginTop: 1 }}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

/** A bare `+` for the nav header — no glassEffect of its own, since iOS 26 glasses header
 *  items automatically. Opens the repo wheel (new coding session). */
export function HeaderNewTabButton({
  onPress,
  scheme,
}: {
  onPress: () => void;
  scheme: 'dark' | 'light';
}) {
  return (
    <Host matchContents colorScheme={scheme}>
      <Button
        onPress={onPress}
        modifiers={[buttonStyle('plain'), frame({ width: 32, height: 32 })]}>
        <Image systemName="plus" size={18} color={ACCENT} />
      </Button>
    </Host>
  );
}

/** A read-only sheet that renders a message as fully selectable text, so any word or line
 *  can be dragged out with the system callout (Copy / Look Up / Share). The long-press menu
 *  reserves the whole-bubble gesture, so this is how you grab just part of a reply. */
function SelectTextSheet({
  visible,
  text,
  dark,
  onClose,
  title = 'Select text',
}: {
  visible: boolean;
  text: string;
  dark: boolean;
  onClose: () => void;
  title?: string;
}) {
  const c = COLORS[dark ? 'dark' : 'light'];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'center',
          padding: 22,
        }}>
        <Pressable
          onPress={() => {}}
          style={{
            backgroundColor: c.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: c.border,
            maxHeight: '80%',
          }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 18,
              paddingTop: 16,
              paddingBottom: 10,
            }}>
            <Text style={{ color: c.foreground, fontSize: 17, fontWeight: '600' }}>
              {title}
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={{ color: ACCENT, fontSize: 16, fontWeight: '600' }}>Done</Text>
            </Pressable>
          </View>
          <RNScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 20 }}>
            {/* A non-editable multiline TextInput is the reliable way to get real drag
             *  selection (with handles + highlight) on iOS — <Text selectable> only
             *  surfaces the long-press callout and never highlights the selection. */}
            <TextInput
              value={text}
              editable={false}
              multiline
              scrollEnabled={false}
              style={{ color: c.foreground, fontSize: 16, lineHeight: 23 }}
            />
          </RNScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Rough length past which a bubble is taller than the screen, so iOS's default lift — a snapshot
 *  of the WHOLE trigger, scaled to fit — squashes it into an unreadable strip. Character count is
 *  a proxy for height (markdown and code blocks make the real thing unknowable from JS), and it
 *  only has to be roughly right: too low costs a bounded preview on a bubble that would have lifted
 *  fine, too high costs the strip we're fixing. */
const LIFT_SQUASH_CHARS = 700;

/** How much of a long reply the lift shows before trailing off. Tuned to stay shorter than the
 *  menu itself so the platter never grows taller than the screen and re-triggers the squash. */
const LIFT_PREVIEW_LINES = 12;

/** Wrap a message in the native long-press context menu — SwiftUI gives the lift,
 *  blur backdrop, and haptic for free. Always offers Copy and Select Text (opens
 *  {@link SelectTextSheet} so part of a reply can be grabbed); `speakText` adds a
 *  Speak/Stop item (Lucid replies) that reads it aloud via the active TTS voice.
 *  Empty → no menu.
 *
 *  A long reply also gets an explicit {@link ContextMenu.Preview}: without one, UIKit lifts a
 *  snapshot of the entire bubble and scales it down to fit, which turns a long reply into a thin
 *  illegible band. Short bubbles deliberately get NO preview — their default lift is the real
 *  bubble rising out of the transcript, which is better than any card we'd substitute. */
function CopyContextMenu({
  text,
  speakText,
  onReply,
  dark,
  separate = false,
  children,
}: {
  text: string;
  speakText?: string;
  onReply?: () => void;
  dark: boolean;
  separate?: boolean;
  children: React.ReactNode;
}) {
  const speaking = useAloudSpeaking();
  const [selecting, setSelecting] = React.useState(false);
  if (!text && !onReply) return <>{children}</>;
  const items = (
    <>
      {onReply && <Button systemImage="arrowshape.turn.up.left" label={separate ? 'Reply to message' : 'Reply'}
        onPress={() => setTimeout(onReply, 200)} />}
      {text ? <Button
        systemImage="doc.on.doc"
        label="Copy"
        onPress={() => void Clipboard.setStringAsync(text)}
      /> : null}
      {text ? <Button
        systemImage="character.cursor.ibeam"
        label="Select Text"
        // Let the native context menu finish dismissing before presenting the RN modal;
        // presenting mid-dismiss can silently drop the sheet on iOS.
        onPress={() => setTimeout(() => setSelecting(true), 200)}
      /> : null}
      {speakText ? (
        speaking ? (
          <Button systemImage="stop.fill" label="Stop" onPress={() => void stopAloud()} />
        ) : (
          <>
            <Button
              systemImage="speaker.wave.2.fill"
              label="Speak"
              onPress={() => void speakAloud(speakText)}
            />
            {/* Speaks the reply and ships a capture of the whole TTS pipeline to the Mac, so a
                Claude session can pin down where Kokoro drops words / collapses pauses. */}
            <Button
              systemImage="stethoscope"
              label="Speak & Diagnose"
              onPress={() => void speakAndDiagnose(speakText)}
            />
          </>
        )
      ) : null}
    </>
  );
  return (
    <>
      {separate ? (
        <VStack alignment="leading" spacing={0} modifiers={[fullWidthLeading]}>
          {children}
          <ContextMenu>
            <ContextMenu.Items>{items}</ContextMenu.Items>
            <ContextMenu.Trigger>
              <Rectangle modifiers={[foregroundStyle('clear'), frame({ maxWidth: Infinity, height: 12 }),
                contentShape(shapes.rectangle()), accessibilityLabel('Message actions')]} />
            </ContextMenu.Trigger>
          </ContextMenu>
        </VStack>
      ) : <ContextMenu>
        <ContextMenu.Items>{items}</ContextMenu.Items>
        {text.length > LIFT_SQUASH_CHARS ? (
          <ContextMenu.Preview>
            <VStack
              alignment="leading"
              modifiers={[padding({ horizontal: 16, vertical: 14 }), frame({ maxWidth: 340 })]}>
              <UIText
                modifiers={[
                  font({ size: 15 }),
                  foregroundStyle(dark ? '#FFFFFF' : '#000000'),
                  lineLimit(LIFT_PREVIEW_LINES),
                ]}>
                {text}
              </UIText>
            </VStack>
          </ContextMenu.Preview>
        ) : null}
        <ContextMenu.Trigger>{children}</ContextMenu.Trigger>
      </ContextMenu>}
      <SelectTextSheet
        visible={selecting}
        text={text}
        dark={dark}
        onClose={() => setSelecting(false)}
      />
    </>
  );
}

// Memoized: a streamed token replaces only the streaming message's object, so every settled
// bubble keeps its `msg` identity and skips re-rendering. Without this each token re-rendered
// the whole transcript, and the cost grew with its length.
/** Thumbnail size for the attached photos echoed inside a sent user bubble. */
const SENT_THUMB = 132;

/**
 * A seam in the transcript rather than a turn: it marks where the thread ended (a workspace
 * switch) while the messages above stay readable. Without it the bubbles would imply a
 * continuity Lucid no longer has, since the resume handle is dropped on a switch even though
 * the transcript is kept.
 */
function NoticeRow({ text }: { text: string }) {
  return (
    <UIText
      modifiers={[
        foregroundStyle(MUTED),
        font({ size: 12 }),
        frame({ maxWidth: Infinity, alignment: 'center' }),
        padding({ vertical: 14, horizontal: 24 }),
      ]}>
      {text}
    </UIText>
  );
}

const UserBubble = React.memo(function UserBubble({
  text,
  images,
  scheme,
  handoff,
  attachmentMessage,
  replyId,
  directSelection,
  showAgentCards,
  replyToMessage,
  openReplySource,
}: {
  replyId?: string;
  directSelection?: boolean;
  showAgentCards?: boolean;
  replyToMessage?: (message: AskMessage, id: string, selection?: string) => void;
  openReplySource?: (source: ConversationSource) => void;
  attachmentMessage?: AskMessage;
  text: string;
  handoff?: AskMessage['agentHandoff'];
  images?: import('@/lib/videoTypes').AttachmentEcho[];
  scheme: 'dark' | 'light';
}) {
  const onReply = attachmentMessage && replyId && replyToMessage
    ? () => replyToMessage(attachmentMessage, replyId) : undefined;
  const selectText = directSelection && !!text && !handoff && !attachmentMessage?.linkedAgentReply;
  const agentCard = showAgentCards && attachmentMessage ? agentCardContent(attachmentMessage) : undefined;
  const onSelectionReply = attachmentMessage && replyId && replyToMessage
    ? (selection: string) => replyToMessage(attachmentMessage, replyId, selection) : undefined;
  const { width: windowWidth } = useWindowDimensions();
  // Shrink the thumbnails so the whole strip fits the content column instead of overflowing it.
  // Fixed 132pt frames don't wrap or shrink, so a full row of attachments (e.g. 4×132 + 3×6 = 546pt)
  // blew past the ~361pt column and forced the entire native host to scale/scroll horizontally. Cap
  // at SENT_THUMB for 1–2 photos; below that, split the available width evenly. 16pt gutter, 6pt gaps.
  const thumbSize = images?.length
    ? Math.min(SENT_THUMB, Math.floor((windowWidth - 32 - (images.length - 1) * 6) / images.length))
    : SENT_THUMB;
  return (
    <VStack
      alignment="leading"
      spacing={6}
      modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      {attachmentMessage?.replyTo && openReplySource ?
        <RNHostView matchContents><SentCodeReplyReference source={attachmentMessage.replyTo}
          onOpen={openReplySource} excerpt={attachmentMessage.codeReply?.excerpt} /></RNHostView> : null}
      {handoff && !agentCard ? <AgentIdentity handoff={handoff} requestId={attachmentMessage?.requestId} /> : null}
      {attachmentMessage?.attachments?.length ? <RNHostView matchContents><ChatAttachments messageId={attachmentMessage.id} attachments={attachmentMessage.attachments} requestId={attachmentMessage.attachmentRequestId ?? attachmentMessage.requestId} computerId={attachmentMessage.attachmentComputerId} dark={scheme === 'dark'} /></RNHostView> : null}
      {images && images.length > 0 ? (
        // Echo the photos the user attached, above their text — a leading-aligned strip so the
        // thumbnails hug the left edge like the bubble. Local file uris (already downscaled).
        <HStack spacing={6} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          {images.map((img) => (
            <VStack key={img.uri} spacing={3}>{img.file ? <FileAttachment attachment={img} size={thumbSize} /> : <Image
              uiImage={img.uri}
              modifiers={[
                resizable(),
                aspectRatio({ contentMode: 'fill' }),
                frame({ width: thumbSize, height: thumbSize }),
                clipShape('roundedRectangle', 14),
                onTapGesture(() => { if (img.video) playVideo(img.video.uri); }),
              ]}
            />}{img.video ? <Button label={`Play · ${Math.ceil(img.video.duration)}s`} onPress={() => playVideo(img.video!.uri)} /> : null}</VStack>
          ))}
        </HStack>
      ) : null}
      {text || onReply ? (
        <CopyContextMenu onReply={onReply} separate={selectText || !!agentCard?.body} text={text} dark={scheme === 'dark'}>
          {agentCard && attachmentMessage ? <CodeAgentCard key={attachmentMessage.id} message={attachmentMessage}
            content={agentCard} scheme={scheme} selectable={directSelection} onSelectionReply={onSelectionReply} /> :
          <VStack alignment="leading" spacing={6} modifiers={[
            padding({ horizontal: 15, vertical: 12 }),
            glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 20 }),
            ...(handoff ? [strokeBorder({ color: '#C7A33E', shape: 'roundedRectangle', cornerRadius: 20, style: { lineWidth: 1 } })] : []),
          ]}>
            {handoff || attachmentMessage?.linkedAgentReply ? <ExpandableAgentMessage key={attachmentMessage?.id} text={text} color={BUBBLE_FG[scheme]} />
              : selectText ? <CodeSelectionContext.Provider value={{ onReply: onSelectionReply }}>
                <CodeSelectableText text={text} color={BUBBLE_FG[scheme]} fitUserMessageWidth />
              </CodeSelectionContext.Provider> : <UIText modifiers={[foregroundStyle(BUBBLE_FG[scheme]), font({ size: 16 })]}>{text || 'Attachments'}</UIText>}
          </VStack>}
        </CopyContextMenu>
      ) : null}
    </VStack>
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
  dark,
}: {
  state: AskMessage['state'];
  note?: string;
  hasBody: boolean;
  elapsed: number;
  failure?: AskMessage['failure'];
  dark: boolean;
}) {
  const [details, setDetails] = React.useState(false);
  if (state === 'incomplete') {
    return <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), fullWidthLeading]}>
      Waiting to sync messages…
    </UIText>;
  }
  if (state === 'interrupted') {
    return (
      <HStack spacing={7} modifiers={[fullWidthLeading]}>
        <WorkingGlyph />
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), fullWidthLeading]}>
          Fetching messages…
        </UIText>
        <ElapsedLabel secs={elapsed} />
      </HStack>
    );
  }
  const text = turnStatusText(state, note, hasBody);
  const status = (
    <HStack spacing={7} modifiers={[fullWidthLeading]}>
      <Image systemName="exclamationmark.triangle.fill" size={13} color={WARN} />
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), fullWidthLeading]}>
        {text}
      </UIText>
    </HStack>
  );
  if (state !== 'error' || !failure) return status;
  return (
    <VStack alignment="leading" spacing={4} modifiers={[fullWidthLeading]}>
      {status}
      {failure.kind ? (
        <UIText modifiers={[foregroundStyle('primary'), font({ size: 13 }), fullWidthLeading]}>
          {providerErrorHint(failure.kind, failure.provider)}
        </UIText>
      ) : null}
      {failure.detail ? (
        <>
          <Button label="Details" onPress={() => setDetails(true)} modifiers={[buttonStyle('borderless'), controlSize('small')]} />
          <SelectTextSheet visible={details} title="Error details" text={formatProviderErrorDetail(failure.detail)}
            dark={dark} onClose={() => setDetails(false)} />
        </>
      ) : null}
    </VStack>
  );
}

/** The live animated indicator that a turn is actively working — a Skia thinking-orb (jakubantalik's
 *  dotted "thought orb", ported to RN). It's a plain RN `<Canvas>`, so inside the chat's SwiftUI tree
 *  it has to be hosted through `RNHostView` (the same RN-in-SwiftUI bridge, not a straight swap for
 *  the old SF Symbol). `size` is the orb's tuned 20pt inline preset; the container box is squared to
 *  match so it lines up on the text baseline. Shared by the pre-first-token "Thinking…" line and the
 *  in-flight tool line so the motion never drops out mid-turn (#313). */
function WorkingGlyph({ size = 20, state = 'working', paused = false }: { size?: 64 | 20; state?: OrbState; paused?: boolean }) {
  const reduceMotion = useReducedMotion();
  return (
    <RNHostView matchContents>
      <ThinkingOrb state={state} size={size} theme="auto" paused={paused || reduceMotion} />
    </RNHostView>
  );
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
  const label = toolLineLabel(tools, working);
  const line = (
    <UIText
      modifiers={[
        foregroundStyle(MUTED),
        font({ size: 12, design: 'monospaced' }),
        fullWidthLeading,
      ]}>
      {label}
    </UIText>
  );
  // While the turn is live, pair the tool line with the shimmering glyph so a long, tool-heavy
  // exploration keeps moving on screen instead of sitting on a static `Read…` and reading as
  // stuck (#313), and tack on the elapsed timer so a slow turn shows it's still counting. Once
  // the turn settles, the tally stands alone.
  if (!working) return line;
  return (
    <HStack spacing={7} modifiers={[fullWidthLeading]}>
      <WorkingGlyph size={20} state={orbStateForTurn(tools, false)} />
      {line}
      <ElapsedLabel secs={elapsed} />
    </HStack>
  );
}

/** The monospace `12s` counter pinned to the trailing edge of a live turn's thinking word / tool
 *  line. Deliberately faint — it's a background heartbeat that shouldn't pull the eye off the reply. */
function ElapsedLabel({ secs }: { secs: number }) {
  if (secs <= 0) return null;
  return (
    <UIText
      modifiers={[foregroundStyle(MUTED), font({ size: 12, design: 'monospaced' }), opacity(0.3)]}>
      {formatElapsed(secs)}
    </UIText>
  );
}

/** Persisted execution duration, also available after reopening the conversation. */
function TotalElapsedLabel({ secs }: { secs: number }) {
  return (
    <HStack modifiers={[fullWidthLeading]}>
      <Spacer />
      <UIText
        modifiers={[
          foregroundStyle(MUTED),
          font({ size: 11, design: 'monospaced' }),
          opacity(0.28),
        ]}>
        {formatElapsed(secs)}
      </UIText>
    </HStack>
  );
}

/** Keep the final reply concise; the saved working log is one tap away. */
function WorkingLog({ log, dark }: { log: string; dark: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading]}>
      <Button onPress={() => setOpen(!open)} modifiers={[buttonStyle('plain')]}>
        <HStack spacing={4}>
          <Image systemName={open ? 'chevron.down' : 'chevron.right'} size={11} color={MUTED} />
          <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>
            {open ? 'Hide working' : 'Show working'}
          </UIText>
        </HStack>
      </Button>
      {open ? <MarkdownView content={log} dark={dark} breaks /> : null}
    </VStack>
  );
}

/** A coding turn's diff, as a tappable `+133 -12`. A full unified diff is unreadable on a phone —
 *  it wraps every long line and pushes the rest of the transcript off screen — so the stat is the
 *  resting state and the diff itself is one tap behind it, like {@link WorkingLog}. */
/** What a coding reply changed. The diff itself stays on the computer: it is unreadable at this
 *  width and was most of the chat's weight. */
function ChangeStat({ changes }: { changes: DiffChanges }) {
  return (
    <HStack spacing={6} modifiers={[fullWidthLeading]}>
      <UIText modifiers={[foregroundStyle(ADDED_GREEN), font({ size: 13, design: 'monospaced' })]}>
        {`+${changes.added}`}
      </UIText>
      <UIText modifiers={[foregroundStyle(REMOVED_RED), font({ size: 13, design: 'monospaced' })]}>
        {`-${changes.removed}`}
      </UIText>
    </HStack>
  );
}

function ApprovalCard({ approval }: { approval: NonNullable<AskMessage['approvals']>[number] }) {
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
  return (
    <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 12 }), fullWidthLeading]}>
      <UIText
        modifiers={[
          font({ size: 16, weight: 'semibold' }),
        ]}>{`Allow ${approval.toolName}?`}</UIText>
      {approval.cwd ? (
        <UIText modifiers={[font({ size: 12 }), foregroundStyle(MUTED)]}>{approval.cwd}</UIText>
      ) : null}
      <UIText modifiers={[font({ size: 12, design: 'monospaced' })]}>
        {JSON.stringify(approval.toolInput ?? {}, null, 2)}
      </UIText>
      <HStack spacing={24} modifiers={[disabled(pending)]}>
        <Button label="Deny" onPress={() => void decide('deny')} />
        <Button label="Allow once" onPress={() => void decide('allow')} />
      </HStack>
    </VStack>
  );
}

const LucidBubble = React.memo(function LucidBubble({
  msg,
  dark,
  onResend,
  onReview,
  replyId,
  directSelection,
  replyToMessage,
  activity = 'inline',
  aggregateRecovery = false,
  showAgentBubble = false,
}: {
  msg: AskMessage;
  dark: boolean;
  onResend?: (lucidId: string) => void;
  replyId?: string;
  directSelection?: boolean;
  replyToMessage?: (message: AskMessage, id: string, selection?: string) => void;
  onReview?: (requestId: string) => void;
  activity?: 'inline' | 'detached' | 'only';
  aggregateRecovery?: boolean;
  showAgentBubble?: boolean;
}) {
  const hasTools = !!msg.tools && msg.tools.length > 0;
  const hasBody = !!msg.text || hasTools || !!msg.approvals?.length || !!msg.artifacts?.length || !!msg.attachments?.length || !!msg.decisions?.length;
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
      <Button label="Review interrupted work" onPress={() => onReview(msg.requestId!)} modifiers={[buttonStyle('borderless'), controlSize('small')]} />
    ) : canResendTurn(msg) && onResend ? (
      <Button
        systemImage="arrow.clockwise"
        label="Resend"
        onPress={() => onResend(msg.id)}
        modifiers={[buttonStyle('borderless'), controlSize('small')]}
      />
    ) : null;
  // Copy / Select Text should grab the prose reply, not the diff — a coding turn's diff was
  // drowning out the message you actually want to copy. Fall back to the diff only when there's no
  // prose (a pure code turn) so the menu still has something and doesn't bail out, taking Speak
  // with it. A no-change turn has diff === '', which is falsy → copyText stays empty and the menu
  // bails, same as a truly empty reply.
  const copyText = msg.text;
  const selectText = directSelection && !!msg.text && !['sending', 'queued', 'streaming', 'interrupted'].includes(msg.state ?? '');
  const onSelectionReply = replyId && replyToMessage ? (selection: string) => replyToMessage(msg, replyId, selection) : undefined;
  // The provider retrying a failed request; the elapsed counter below re-renders this each second.
  const retrying = working ? retryLine(msg) : undefined;
  const jobWait = working && !msg.approvals?.length && !msg.compacting && !retrying ? msg.jobWait : undefined;
  const thinkingWord = useThinkingWord(activity !== 'detached' && working && !hasBody && !msg.compacting && !retrying && !jobWait);
  // Seconds this turn has been processing — shown beside the thinking word and the live tool line.
  const elapsed = useElapsedSeconds(activity !== 'detached' && !missingCodeReply && !jobWait && isActiveTurn(msg), msg);
  // Reveal the reply smoothly while it streams; settled bubbles show their full text at once.
  const revealed = useRevealedText(activity === 'only' ? '' : msg.text, activity !== 'only' && working);
  const workingLog = workingLogText(msg.log, msg.text);
  const showConnectionNotice = useTurnConnectionNotice(msg, aggregateRecovery);
  const connectionStatus = missingCodeReply
    ? <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), fullWidthLeading]}>Incomplete reply</UIText>
    : showConnectionNotice
    ? <TurnStatus state={msg.state} note={msg.note} hasBody={hasBody} elapsed={elapsed} failure={msg.failure} dark={dark} />
    : <WorkingGlyph />;
  const liveStatus = jobWait ? (
    <HStack spacing={7} modifiers={[fullWidthLeading]}>
      <WorkingGlyph state="searching" paused />
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: hasBody ? 13 : 15 })]}>{jobWait}</UIText>
    </HStack>
  ) : !hasBody ? (
    <HStack spacing={7} modifiers={[fullWidthLeading]}>
      <WorkingGlyph size={20} state={orbStateForTurn(msg.tools, false)} />
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 })]}>{msg.compacting ? 'Compacting context…' : retrying ?? `${thinkingWord}…`}</UIText>
      <Spacer />
      <ElapsedLabel secs={elapsed} />
    </HStack>
  ) : <>
    {!hasTools ? <HStack modifiers={[fullWidthLeading]}><WorkingGlyph size={20} state="shaping" /></HStack> : null}
    {msg.compacting || retrying ? <HStack spacing={7} modifiers={[fullWidthLeading]}>
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 })]}>{msg.compacting ? 'Compacting context…' : retrying}</UIText>
      <Spacer /><ElapsedLabel secs={elapsed} />
    </HStack> : <ToolLine tools={msg.tools ?? []} working elapsed={elapsed} />}
  </>;

  const turnActivity = working ? liveStatus : abnormal ? connectionStatus : null;
  if (activity === 'only') return turnActivity;
  if (activity === 'detached' && !hasBody) return null;

  if (isQueuedTurn(msg)) return null;
  if (isPendingTurn(msg)) {
    if (!showConnectionNotice) return <HStack modifiers={[fullWidthLeading]}><WorkingGlyph /></HStack>;
    return (
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 }), fullWidthLeading]}>
        {msg.note || (msg.state === 'sending' ? 'Sending…' : 'Waiting for computer…')}
      </UIText>
    );
  }
  if (msg.state === 'cancelled' && !hasBody) {
    return (
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 }), fullWidthLeading]}>
        Stopped.
      </UIText>
    );
  }
  // Interrupted / cut-off / errored before anything streamed → just the status line.
  if (abnormal && !hasBody) {
    return (
      <VStack alignment="leading" spacing={2} modifiers={[fullWidthLeading]}>
        {connectionStatus}
        {resendButton}
      </VStack>
    );
  }
  if (working && !hasBody) return liveStatus;

  const replyBody = msg.text ? selectText ? (
    <CodeSelectionContext.Provider value={{ onReply: onSelectionReply }}>
      <MarkdownView content={msg.text} dark={dark} />
    </CodeSelectionContext.Provider>
  ) : <MarkdownView content={revealed} dark={dark} /> : null;

  return (
    <CopyContextMenu onReply={replyId && replyToMessage ? () => replyToMessage(msg, replyId) : undefined} separate={selectText} text={copyText} speakText={msg.text || undefined} dark={dark}>
      <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading, padding({ vertical: 3 })]}>
        {working
          ? msg.approvals?.map((approval) => <ApprovalCard key={approval.id} approval={approval} />)
          : null}
        {msg.freshStart ? (
          // The daemon couldn't resume the prior session and answered fresh — this reply has no
          // memory of earlier turns. Say so plainly rather than let the context loss be silent.
          <UIText modifiers={[foregroundStyle('#FF9F0A'), font({ size: 12 }), fullWidthLeading]}>
            ♻︎ Couldn’t resume the earlier thread — answered from a fresh start (no memory of earlier
            messages).
          </UIText>
        ) : null}
        {msg.checkpointWarning ? (
          <UIText modifiers={[foregroundStyle('#FF9F0A'), font({ size: 12 }), fullWidthLeading]}>
            {msg.checkpointWarning}
          </UIText>
        ) : null}
        {showAgentBubble && replyBody ? <CodeAgentBubble dark={dark}>{replyBody}</CodeAgentBubble> : replyBody}
        {msg.decisions?.length ? <DecisionSummary sets={msg.decisions} scheme={dark ? 'dark' : 'light'} /> : null}
        {msg.attachments?.length ? <RNHostView matchContents><ChatAttachments messageId={msg.id} attachments={msg.attachments} requestId={msg.attachmentRequestId ?? msg.requestId} computerId={msg.attachmentComputerId} dark={dark} /></RNHostView> : null}
        {msg.artifacts?.length ? (
          // Keep attachment taps out of the transcript's reveal-composer gesture.
          <VStack modifiers={[onTapGesture(() => {})]}>
            <RNHostView matchContents><ArtifactCards artifacts={msg.artifacts} dark={dark} /></RNHostView>
          </VStack>
        ) : null}
        {!isActiveTurn(msg) ? (
          <ToolLine tools={msg.tools ?? []} working={false} elapsed={elapsed} />
        ) : null}
        {msg.changes ? (
          <>
            <UIText modifiers={[foregroundStyle(ACCENT), font({ size: 12 }), fullWidthLeading]}>
              {turnOutcome(msg.mode, msg.branch)}
            </UIText>
            <ChangeStat changes={msg.changes} />
          </>
        ) : null}
        {workingLog ? <WorkingLog log={workingLog} dark={dark} /> : null}
        {activity === 'inline' ? turnActivity : null}
        {resendButton}
        {msg.state === 'cancelled' ? (
          <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 }), fullWidthLeading]}>
            Stopped
          </UIText>
        ) : null}
        {/* Once the turn lands, the live counter's frozen final value becomes a faint footer — the
            timer earns its keep at the end by showing how long the reply took. */}
        {msg.state === 'done' && elapsed > 0 ? <TotalElapsedLabel secs={elapsed} /> : null}
      </VStack>
    </CopyContextMenu>
  );
});

/** A tappable hint shown on an empty transcript: an SF Symbol + label that prefills the
 *  composer with `prompt` (educates on what Lucid can do without committing an action). */
type SFSymbol = NonNullable<React.ComponentProps<typeof Image>['systemName']>;
export type Suggestion = { icon: SFSymbol; label: string; prompt: string };

/** Renders an <EmptyNote>. The action is a plain accent-colored line rather than a button: it sits
 *  in a reading block, and a glass capsule here would compete with the suggestion pills below it
 *  for the eye when only one of them starts work. */
function EmptyNoteView({ note, fg }: { note: EmptyNote; fg: string }) {
  return (
    <VStack
      spacing={5}
      alignment="leading"
      modifiers={[frame({ maxWidth: Infinity }), padding({ top: 24, leading: 6, trailing: 6 })]}>
      <UIText modifiers={[foregroundStyle(fg), font({ size: 15, weight: 'semibold' })]}>
        {note.title}
      </UIText>
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 })]}>{note.body}</UIText>
      {note.action ? (
        <UIText
          modifiers={[
            foregroundStyle(ACCENT),
            font({ size: 13 }),
            padding({ top: 3 }),
            contentShape(shapes.rectangle()),
            onTapGesture(note.action.onPress),
          ]}>
          {note.action.label}
        </UIText>
      ) : null}
    </VStack>
  );
}

/** Silence spoken replies. During a voice session the button stays in place,
 * muted between replies; otherwise it appears only while speech is playing. */
function SilenceFab({ voiceOpen }: { voiceOpen: boolean }) {
  const speaking = useAloudSpeaking();
  // Outside a session the composer carries its own controls, so this only earns its space while
  // something is actually speaking. Inside one it stays put for the whole session — a button that
  // pops in exactly when you need it is a moving target — and mutes when there's nothing to
  // silence, where a tap is a harmless no-op.
  if (!voiceOpen && !speaking) return null;
  return (
    <Button onPress={() => void stopAloud()} modifiers={[buttonStyle('plain')]}>
      <Image
        systemName="speaker.slash.fill"
        size={FAB_ICON_SIZE}
        color={speaking ? ACCENT : MUTED}
        modifiers={fabGlass(FAB_DIAMETER)}
      />
    </Button>
  );
}

/**
 * Jump back to the newest message (GH #116) — WITHOUT opening the keyboard, which is what a
 * transcript tap does.
 *
 * A full-size control in the left column. It used to be a smaller circle floated
 * on its own in the middle of the ZStack, which put it squarely over the composer whenever the
 * keyboard was up: the composer rides above the keys, the arrow's own bottom padding didn't, and the
 * two landed on each other. Sharing the interrupt column means one thing owns that geometry.
 *
 * Unmounts once the end of the transcript is in view (see AT_END_SLACK) rather than fading in place
 * — the same self-gating the other two fabs in this column do, and it keeps the column from
 * reserving room for a control that has nothing to offer.
 */
function JumpToNewestFab({
  endInView,
  onPress,
}: {
  endInView: boolean;
  onPress: () => void;
}) {
  if (endInView) return null;
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain'), accessibilityLabel('Jump to newest')]}>
      <Image
        systemName="arrow.down"
        size={FAB_ICON_SIZE}
        color={ACCENT}
        modifiers={fabGlass(FAB_DIAMETER)}
      />
    </Button>
  );
}

/**
 * The transcript + pinned composer, shared by both Lucid surfaces. A ZStack floats
 * the translucent glass composer over the scroll content; SwiftUI keyboard-avoidance
 * lifts it above the keyboard natively. On an empty transcript, `suggestions` (if any)
 * render as glass pills that prefill the composer on tap.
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
  shell,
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
  /** Called after the native transcript has laid out, including an empty conversation. */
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
  shell?: ShellCommandsView;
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
  /** SwiftUI `Menu`s (no Host) in display order. Compact iPhone Code stacks these above the composer. */
  fab?: React.ReactNode;
  /** SwiftUI @expo/ui content ONLY (renders inside this surface's Host, like `fab` and the
   *  suggestion pills — no RN nodes, no inner Host). When set it REPLACES the messages/suggestions
   *  block; the composer, fabs, keyboard, and bottom reserve are untouched. A replacement view rides
   *  in here so the worktree screen keeps the Code chrome. */
  transcriptOverride?: React.ReactNode;
  /** Height of the transparent blur header the scroll extends *under*. Applied as top padding
   *  on the scroll CONTENT (not an outer view) so the first row clears the header while older
   *  rows scroll up beneath it and get blurred by `headerBlurEffect` — the native fade. */
  topInset?: number;
  /**
   * Height the floating tab bar occupies *above the bottom safe area* — i.e. `BAR_RESERVED`, NOT
   * the full clearance. The surface's `Host` runs full-height and SwiftUI already insets its
   * content by the home indicator, so passing the full clearance double-counts that inset and
   * floats the composer a home-indicator's-height above the bar.
   *
   * With that in hand: the transcript scrolls *behind* the translucent bar, and this lifts the
   * composer + fab column to sit flush *above* it and reserves the matching room under the newest
   * message. Backs off to 0 while the keyboard is up (the keyboard covers the bar, and the composer
   * must ride flush above the keys). Default 0 keeps the read-only sheet and the Lucid pod, which
   * aren't under the bar, exactly as they were.
   */
  bottomInset?: number;
}) {
  const internalComposerRef = React.useRef<LucidComposerHandle>(null);
  const composerRef = externalComposerRef ?? internalComposerRef;
  const openTaskLink = React.useContext(CodeTaskLinkContext);
  const conversationKey = draftKey ?? (composerRole === 'chat' ? 'chat' : 'code');
  const decisionSets = React.useMemo(() => messages.flatMap((message) => message.decisions ?? []), [messages]);
  const decisions = useDecisionComposer(conversationKey, decisionSets);
  const readyForAnswers = React.useCallback(
    () => readyToSend(feature ?? (composerRole === 'chat' ? 'ask' : 'code'), provider),
    [feature, composerRole, provider]
  );
  // The selectable iPhone composer follows the same scroll phase as the queue and controls.
  // The legacy transcript keeps its composer tucked away while reading history.
  const wide = useIsLargeScreen();
  const wideRef = React.useRef(wide);
  wideRef.current = wide;
  const [hideLegacyComposer, setLegacyComposerHidden] = React.useState(false);
  const directSelection = shouldSelectCodeText(feature, readOnly);
  const iPhoneCode = feature === 'code' && Platform.OS === 'ios' && !Platform.isPad;
  const compactIPhoneCode = iPhoneCode && !wide;

  const showComposer = React.useCallback(() => setLegacyComposerHidden(false), []);
  // The session fabs slide fully off the right edge while the transcript is being actively
  // scrolled, and return where the scroll settles. Translate and disable the column because
  // opacity/scaleEffect on a SwiftUI Menu breaks its tap target.
  const [hideFabs, setFabHidden] = React.useState(false);
  // A decision card sits where the floating buttons are, so they leave while one is open.
  const scrolling = !wide && hideFabs;
  const fabHidden = scrolling || decisions.cardOpen;
  const accessoryHidden = directSelection && scrolling;
  const composerHidden = directSelection ? scrolling && !voice?.open : !wide && hideLegacyComposer;
  React.useEffect(() => {
    if (wide) {
      setLegacyComposerHidden(false);
      setFabHidden(false);
      useTabBarStore.getState().setHidden(false);
    }
  }, [wide]);
  // The floating bottom stack, measured rather than assumed, so the transcript can reserve exactly
  // what it covers and the newest message always clears the fab column. Voice controls can come
  // and go mid-conversation, and right-aligned user bubbles land squarely under the fabs.
  //
  // The composer and accessories can disappear independently. Latch their measured heights so
  // hiding either doesn't resize the transcript underneath an in-progress scroll. The reserve is
  // inside the ScrollView and the measured views are its siblings in the ZStack.
  const [fabStackHeight, setFabStackHeight] = React.useState(FAB_DIAMETER);
  const [sessionFabsWidth, setSessionFabsWidth] = React.useState(FAB_DIAMETER);
  const [composerHeight, setComposerHeight] = React.useState(BOTTOM_RESERVE_MIN - FAB_DIAMETER);
  const [accessoryHeight, setAccessoryHeight] = React.useState(0);
  const aboveComposerHeight = directSelection ? accessoryHeight : 0;
  const { width: windowWidth } = useWindowDimensions();

  const keyboardUp = useDockedKeyboard(bottomInset);
  // Voice controls can share a row when the keyboard narrows vertical space. The compact
  // iPhone Code session menus keep their order in a column across scroll and keyboard changes.
  const FabStack = keyboardUp && !wide ? HStack : VStack;
  const SessionFabStack = compactIPhoneCode || (!directSelection && composerHidden) ? VStack : HStack;
  // Wide layouts keep the left controls in the margin. The right menus need their own
  // clearance above the composer now that they form a row instead of a narrow side column.
  const fabClearance = wide
    ? (fab ? FAB_DIAMETER + BOTTOM_STACK_SPACING : 0)
    : fabStackHeight + BOTTOM_STACK_SPACING;
  const liftInset = keyboardUp ? 0 : bottomInset;
  const navbarHasStop = useChatStopStore((state) => state.onStop !== null);
  const stopInNavbar = wide && bottomInset > 0 && !keyboardUp && navbarHasStop;

  // With no composer or fabs docked there's nothing to reserve space for — keeping the 154pt
  // floor would leave a dead band under the last message in the read-only sheet.
  //
  // `bottomInset` is added flat (not the keyboard-aware `liftInset`) so the reserve stays constant
  // across a keyboard toggle — resizing the scroll content mid-animation is exactly what the
  // measured split above works to avoid. Keyboard-down it lands the newest message right on the
  // lifted composer; keyboard-up it's a touch generous, which is the harmless direction.
  const bottomReserve = readOnly
    ? BOTTOM_RESERVE_GAP
    : Math.max(
        BOTTOM_RESERVE_MIN,
        fabClearance + composerHeight + aboveComposerHeight + BOTTOM_RESERVE_GAP
      ) + bottomInset;
  // Focusing the composer straight from a reveal action races its own re-render: the
  // field still carries `disabled(true)` at that instant, and SwiftUI drops a focus on a disabled
  // TextField — which is why the keyboard only came up on some taps. Instead the tap records
  // intent, and we focus once the un-disabled props have actually reached the native view.
  const [focusOnReveal, setFocusOnReveal] = React.useState<{ atEnd?: boolean }>();
  const revealComposerAndFocus = React.useCallback((atEnd?: boolean) => {
    setFocusOnReveal({ atEnd });
    showComposer();
  }, [showComposer]);
  const focusQueuedDraft = () => {
    if (directSelection) revealComposerAndFocus(true);
    else composerRef.current?.focus({ atEnd: true });
  };
  const { editing, edit } = useQueuedMessageEditing({
    messages,
    draftKey: conversationKey,
    cancel: onDropQueued,
    focus: focusQueuedDraft,
    voiceOpen: voice?.open,
  });
  const queue = useOutboxQueue({
    draftKey: conversationKey,
    messages,
    drop: onDropQueued,
    edit,
    focus: focusQueuedDraft,
    voiceOpen: voice?.open,
  });
  const replyId = (message: AskMessage) =>
    !readOnly && !editing && codeReply?.canSelect ? codeReplyMessageId(message, messages) : undefined;
  const replyUI = React.useRef({ codeReply, editing, directSelection, voice });
  React.useLayoutEffect(() => { replyUI.current = { codeReply, editing, directSelection, voice }; });
  const replyToMessage = React.useCallback((message: AskMessage, id: string, selection?: string) => {
    const current = replyUI.current;
    if (current.editing || current.codeReply?.scopeKey !== codeReply?.scopeKey || !current.codeReply?.select(message, id, selection)) return;
    if (current.voice?.open) current.voice.onClose();
    revealComposerAndFocus();
  }, [codeReply?.scopeKey, revealComposerAndFocus]);
  const openReplySource = React.useCallback((source: ConversationSource) => {
    if (replyUI.current.codeReply?.scopeKey === codeReply?.scopeKey) replyUI.current.codeReply?.open(source);
  }, [codeReply?.scopeKey]);

  React.useEffect(() => {
    if (composerHidden || editing || voice?.open || !focusOnReveal) return;
    const raf = requestAnimationFrame(() => {
      composerRef.current?.focus(focusOnReveal);
      setFocusOnReveal(undefined);
    });
    return () => cancelAnimationFrame(raf);
  }, [composerHidden, composerRef, editing, focusOnReveal, voice?.open]);

  // Drives the jump-to-newest fab: is the tail of the transcript on screen? Deliberately NOT
  // `composerHidden`, which a transcript tap clears while the user is still scrolled far up — the
  // arrow has to survive that. Starts true so a freshly mounted (bottom-anchored) transcript doesn't
  // flash it.
  const [endInView, setEndInView] = React.useState(true);
  const [hasNewer, setHasNewer] = React.useState(false);
  const showJumpToNewest = !transcriptOverride && (!compactIPhoneCode || hasNewer);
  const codeTranscript = feature === 'code' && !transcriptOverride;
  const reduceMotion = useReducedMotion();
  const scrollTarget = useNativeState<string | null>(null);
  const followEnd = React.useRef(true);
  const lastGeometry = React.useRef<ScrollGeometry | undefined>(undefined);
  const lastPhase = React.useRef<ScrollPhase>('idle');
  const pendingEnd = React.useRef<number | undefined>(undefined);
  const scrollToBottom = React.useCallback(() => {
    followEnd.current = true;
    setHasNewer(false);
    if (pendingEnd.current !== undefined) return;
    // Clear on a separate frame so a previous BOTTOM_ID binding can be written again.
    scheduleOnUI(() => {
      'worklet';
      scrollTarget.value = null;
    });
    pendingEnd.current = requestAnimationFrame(() => {
      pendingEnd.current = undefined;
      if (!followEnd.current) return;
      if (codeTranscript && !reduceMotion) {
        withAnimation(Animation.easeInOut({ duration: 0.2 }), () => {
          'worklet';
          scrollTarget.value = BOTTOM_ID;
        });
      } else {
        scheduleOnUI(() => {
          'worklet';
          scrollTarget.value = BOTTOM_ID;
        });
      }
    });
  }, [codeTranscript, reduceMotion, scrollTarget]);

  // Only the newest `limit` messages are rendered; scrolling near the top grows the window.
  // Everything is already in memory, so growing it is instant — no spinner, no fetch.
  const [limit, setLimit] = React.useState(WINDOW_SIZE);
  const growingRef = React.useRef(false);

  // The Code tab reuses this component across repos, so a session swap must re-window to the
  // newest messages. Resetting in an effect would first commit one oversized window (the old
  // limit against the new transcript) — the exact mount cost we're removing. Adjusting state
  // during render makes React re-run this function before it renders any children.
  const sessionKey = olderHistory?.scope ?? (feature === 'code' ? draftKey : messages[0]?.id) ?? '';
  const [windowedSession, setWindowedSession] = React.useState(sessionKey);
  if (windowedSession !== sessionKey) {
    setWindowedSession(sessionKey);
    setLimit(WINDOW_SIZE);
    growingRef.current = false;
    followEnd.current = true;
    lastGeometry.current = undefined;
    // The new transcript opens at its end (`defaultScrollAnchor('bottom')`), so a stale "scrolled
    // up" from the session you just left would otherwise strand the jump-to-newest fab on screen
    // until the next scroll.
    setEndInView(true);
    setHasNewer(false);
  }

  const transcript = React.useMemo(() => perf.time('transcript.build', () => {
    const rows = transcriptMessages(messages);
    return iPhoneCode ? visibleCodeAgentMessages(rows) : rows;
  }), [messages, iPhoneCode]);
  const tail = transcript.at(-1);
  const latestId = tail?.id;
  const latestText = tail?.text;
  const previousTail = React.useRef<{ sessionKey: string; id?: string; text?: string } | undefined>(undefined);
  React.useEffect(() => {
    const previous = previousTail.current;
    previousTail.current = { sessionKey, id: latestId, text: latestText };
    if (compactIPhoneCode && !followEnd.current && previous?.sessionKey === sessionKey &&
      previous.id && (previous.id !== latestId || previous.text !== latestText)) {
      setHasNewer(true);
    }
  }, [compactIPhoneCode, latestId, latestText, sessionKey]);
  // The stutter meter (#504): what this chat holds, how often it redraws, and JS frame time
  // while it is on screen.
  React.useEffect(() => {
    perf.set('chat.messages', messages.length);
    perf.set('chat.chars', messages.reduce((total, message) => total + message.text.length, 0));
  }, [messages]);
  React.useEffect(noteChatRender);
  React.useEffect(() => watchFrames(), []);
  const gapRow = React.useMemo(() => historyGapRow(transcript, olderHistory?.boundary),
    [transcript, olderHistory?.boundary]);
  const [historyHead, setHistoryHead] = React.useState({ session: sessionKey, id: transcript[0]?.id });
  const firstId = transcript[0]?.id;
  let prepended = 0;
  if (historyHead.session !== sessionKey || historyHead.id !== firstId) {
    if (olderHistory && historyHead.session === sessionKey && historyHead.id) {
      prepended = Math.max(0, transcript.findIndex(row => row.id === historyHead.id));
      if (prepended) setLimit(n => n + prepended);
    }
    setHistoryHead({ session: sessionKey, id: firstId });
  }
  const { shown, earlierCount } = useTranscriptRows(transcript, limit, sessionKey,
    codeTranscript && !followEnd.current);
  const gapLabel = gapRow && olderHistory ? historyGapLabel(olderHistory.status) : undefined;
  const { start: startHistoryDrag, stop: stopHistoryDrag, observe: observeHistory, showControl } =
    useHistoryScroll(transcriptOverride || gapRow ? undefined : olderHistory, shown.length === transcript.length);
  const activityToMove = iPhoneCode ? activityAfterLinkedReports(transcript) : undefined;
  const trailingActivity = activityToMove?.state === 'streaming' ? activityToMove : undefined;
  const aggregateRecovery = feature === 'code';
  const showShell = !!shell && !!(shell.records.length || shell.pending || shell.unresolved || shell.notice);

  // The native scroll callback must stay identity-stable, so it reads live values off refs
  // rather than closing over them.
  const limitRef = React.useRef(limit);
  const totalRef = React.useRef(transcript.length);
  limitRef.current = shown.length;
  totalRef.current = transcript.length;
  // Same reason: whether this surface is one of the bar-docked ones (see `bottomInset`).
  const barDockedRef = React.useRef(bottomInset > 0);
  barDockedRef.current = bottomInset > 0;

  // Never leave the bar hidden behind us. This surface can go away mid-scroll — a push from a fab,
  // a session switch, the wheel opening over it — and the closing `idle` that would have revealed
  // the bar never arrives. (LucidTabBar reveals on navigation too; this covers the rest.)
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

  React.useEffect(() => () => {
    if (pendingEnd.current !== undefined) cancelAnimationFrame(pendingEnd.current);
    pendingEnd.current = undefined;
  }, [sessionKey]);

  const observeScrollGeometry = useScrollGeometryChange(React.useCallback((geo: ScrollGeometry) => {
    observeHistory(geo.contentOffsetY, geo.contentHeight, geo.containerHeight);
    const previous = lastGeometry.current;
    lastGeometry.current = geo;
    if (!codeTranscript) return;
    const remaining = geo.contentHeight - geo.containerHeight - geo.contentOffsetY;
    const phase = lastPhase.current;
    if (phase === 'interacting' || phase === 'decelerating') {
      followEnd.current = remaining <= FOLLOW_END_SLACK;
    } else if (phase !== 'tracking' && followEnd.current && remaining > 1 && previous &&
      (previous.contentHeight !== geo.contentHeight || previous.containerHeight !== geo.containerHeight)) {
      scrollToBottom();
    }
  }, [codeTranscript, observeHistory, scrollToBottom]));
  const onScroll = React.useCallback(
    (
      phase: ScrollPhase,
      geo: ScrollGeometry,
    ) => {
      // The fabs hide on any *user-driven* scroll motion and return on `idle`. `animating` is a
      // programmatic scroll (e.g. the bottom anchor pinning a new message), so it must NOT hide
      // them — otherwise every incoming reply would flick them away.
      const { directSelection } = replyUI.current;
      // The native phase marks the beginning of a drag even when its geometry still samples the
      // bottom. A tracking touch alone can be the start of a text selection.
      if (phase === 'interacting' && lastPhase.current !== 'interacting')
        startHistoryDrag(geo.contentOffsetY);
      observeHistory(geo.contentOffsetY, geo.contentHeight, geo.containerHeight);
      if (phase === 'idle' || phase === 'animating') stopHistoryDrag();
      lastPhase.current = phase;
      const dragging = phase === 'interacting' || phase === 'decelerating';
      const scrolling = dragging || (!directSelection && phase === 'tracking');
      perf.scrolling(scrolling);
      setFabHidden(!wideRef.current && scrolling);
      // The tab bar goes with them, the way iOS 26 minimizes a native one under a moving scroll
      // view. Only from a surface actually docked under the bar (`bottomInset`) — the read-only
      // transcript sheet is presented over it and has no business moving it.
      if (barDockedRef.current) useTabBarStore.getState().setHidden(!wideRef.current && scrolling, directSelection);

      const remaining = geo.contentHeight - geo.containerHeight - geo.contentOffsetY;
      if (dragging) followEnd.current = remaining <= FOLLOW_END_SLACK;
      if (phase === 'idle' && remaining <= FOLLOW_END_SLACK) setHasNewer(false);
      if (!directSelection) {
        // The legacy composer returns right at the end on a settled scroll.
        const nearBottom = remaining <= 48;
        // Automatic following can briefly be far from the end during its animation.
        if (wideRef.current || (phase === 'idle' && nearBottom)) setLegacyComposerHidden(false);
        else if (!nearBottom && (codeTranscript ? scrolling : phase !== 'idle')) setLegacyComposerHidden(true);
      }

      // The arrow's band is far wider (AT_END_SLACK) and it goes on ANY phase, so dragging into the
      // last section drops it there and then instead of leaving it hovering over the final bubble.
      // It only comes BACK on a user-driven phase: a settled scroll that isn't near the end is also
      // what mount looks like — one `idle` at offset 0, fired before `defaultScrollAnchor('bottom')`
      // lands — and trusting that showed the arrow on a transcript already at its end.
      if (remaining <= AT_END_SLACK) setEndInView(true);
      else if (scrolling) setEndInView(false);

      // Reveal buffered history before the user hits the edge of the rendered window.
      if (
        geo.contentOffsetY < LOAD_EARLIER_THRESHOLD &&
        !growingRef.current &&
        limitRef.current < totalRef.current
      ) {
        growingRef.current = true;
        setLimit((n) => Math.min(Math.max(n, limitRef.current) + WINDOW_STEP, totalRef.current));
      }
    },
    [codeTranscript, observeHistory, startHistoryDrag, stopHistoryDrag]
  );

  // On a wide iPad canvas, inset the transcript and composer into a centered column rather than
  // letting text, diffs, and the input run the full ~1366pt width. `gutter` is the symmetric side
  // inset that centers that column; it's 0 on a phone (and on a narrow Split View tile, where
  // useIsLargeScreen() is false), so this is a no-op there. The board's pile reads the same hook
  // for the column width it has to draw itself into.
  const { gutter } = useCodeColumn();
  const TranscriptStack = feature === 'code' ? LazyVStack : VStack;
  const aboveComposer = <>
    {transcriptOverride ? null : <DecisionDock scheme={scheme} keyboardUp={keyboardUp} />}
    <QueueStrip
      messages={queue.messages}
      scheme={scheme}
      onDrop={queue.onDrop}
      onEdit={queue.onEdit}
      onRetry={queue.onRetry}
      onSteer={onSteerQueued}
      onResume={onResumeQueued}
      maxHeight={keyboardUp ? 100 : 180}
    />
  </>;

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <DecisionProvider conversation={conversationKey} sets={decisionSets} composerRef={composerRef} onOpen={showComposer}
        onSubmit={onSubmit} ready={readyForAnswers}>
      <ZStack alignment="bottom" modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
        {/* This modifier list must keep the SAME LENGTH for the surface's whole life. A modifier
            that spreads in and out rebuilds the ScrollView on the SwiftUI side, and an `RNHostView`
            anywhere below it does not survive that rebuild — it comes back with no RN content and
            no error. That is what emptied the Squad board whenever `transcriptOverride` arrived
            after mount (`modeFor` flips in-place → worktree on store hydration and again when the
            daemon's repo list says `allowInPlace: false`). Values may change freely; the shape
            may not. Gate on a view, never on the array. */}
        <React.Profiler id="chat" onRender={(_id, _phase, ms) => perf.add('chat.render.ms', ms)}>
        <ScrollView
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity }),
            // Chat reads bottom-up (newest by the composer); a replacement view reads top-down (status
            // groups from the top), so a short/empty board sits up top instead of floating low.
            defaultScrollAnchor(transcriptOverride ? 'top' : 'bottom'),
            // Keep Code layout updates from snapping straight to the bottom before following animates.
            defaultScrollAnchorForRole(codeTranscript || transcriptOverride ? 'top' : 'bottom', 'sizeChanges'),
            scrollDismissesKeyboard('interactively'),
            onScrollPhaseChange(onScroll),
            observeScrollGeometry!,
            codeTaskLinks(codeTaskLink.source, openTaskLink),
            // Anchor the start of the visible reading area. Pinning its last row would
            // move earlier text when a reply above that last row grows during recovery.
            scrollPosition(scrollTarget, { anchor: codeTranscript ? 'top' : 'bottom' }),
          ]}>
          {/* Stable row targets let SwiftUI keep the same content visible when a page prepends. */}
          <TranscriptStack
            spacing={12}
            alignment="leading"
            modifiers={[
              // A matchContents row can report the whole scene width on return. Accept the
              // inset proposal even then, or the extra 32pt widens the composer and FABs too.
              // Keep narrower rows at the leading edge of that proposal.
              iPhoneCode ? frame({ minWidth: 0, maxWidth: Infinity, alignment: 'leading' }) : frame({ maxWidth: Infinity }),
              padding({ horizontal: TRANSCRIPT_INSET + gutter, top: topInset + 16 }),
              scrollTargetLayout(),
              onGeometryChange(() => onReady?.()),
              // The legacy transcript accepts taps in its gaps. Keep the recognizer off the
              // selectable transcript, including in voice mode, so text and hosted cards own
              // their gestures and opening voice never changes this modifier list.
              ...(!directSelection ? [
                contentShape(shapes.rectangle()),
                onTapGesture(() => {
                  // Voice sessions use taps outside the waveform to cancel (#316).
                  if (voice?.open) {
                    voice.onClose();
                    return;
                  }
                  if (composerHidden) revealComposerAndFocus();
                }),
              ] : []),
            ]}>
            {/* A second target lets the legacy transcript write BOTTOM_ID again after it scrolls away. */}
            <HStack modifiers={[frame({ maxWidth: Infinity, height: 1 }), id(TOP_ID)]}>
              <Spacer />
            </HStack>
            {!gapRow && showControl && olderHistory && olderHistory.status !== 'end' && !transcriptOverride ? (
              <Button label={olderHistory.status === 'error' ? 'Retry earlier messages'
                : olderHistory.status === 'loading' ? 'Loading earlier messages…' : 'Earlier messages'}
                onPress={olderHistory.load} modifiers={[buttonStyle('borderless'), frame({ minHeight: 44 }),
                  disabled(olderHistory.status === 'loading')]} />
            ) : null}
            {transcriptOverride ? (
              transcriptOverride
            ) : messages.length === 0 ? emptyTip || showShell ? null : (
              // Wrapper so the mode note can sit above whichever empty body applies. With no note
              // this is a single-child VStack — `spacing` never applies, so the layout is byte-for
              // -byte what it was before.
              <VStack spacing={14} alignment="leading" modifiers={[frame({ maxWidth: Infinity })]}>
                {emptyNote ? (
                  <EmptyNoteView note={emptyNote} fg={COLORS[scheme].foreground} />
                ) : null}
                {suggestions && suggestions.length > 0 ? (
                  // Educate on an empty transcript: an intro line + tappable glass pills that
                  // prefill the composer (never auto-send), left-aligned as a menu of examples.
                  <VStack
                    spacing={9}
                    alignment="leading"
                    modifiers={[
                      frame({ maxWidth: Infinity }),
                      // The note already spends the top gap when it's there.
                      padding({ top: emptyNote ? 0 : 24, bottom: 8 }),
                    ]}>
                    <UIText
                      modifiers={[
                        foregroundStyle(MUTED),
                        font({ size: 14 }),
                        padding({ leading: 6, bottom: 6 }),
                      ]}>
                      {emptyHint}
                    </UIText>
                    {suggestions.map((s) => (
                      <HStack
                        key={s.label}
                        spacing={9}
                        modifiers={[
                          padding({ horizontal: 14, vertical: 10 }),
                          glassEffect({
                            glass: { variant: 'regular', interactive: true },
                            shape: 'capsule',
                          }),
                          contentShape(shapes.capsule()),
                          onTapGesture(() => composerRef?.current?.setText(s.prompt)),
                        ]}>
                        <Image systemName={s.icon} size={14} color={ACCENT} />
                        {/* One line always — keeps every pill a tidy single-row capsule. */}
                        <UIText
                          modifiers={[
                            foregroundStyle(COLORS[scheme].foreground),
                            font({ size: 13 }),
                            lineLimit(1),
                          ]}>
                          {s.label}
                        </UIText>
                      </HStack>
                    ))}
                  </VStack>
                ) : emptyHint ? (
                  <UIText
                    modifiers={[
                      foregroundStyle(MUTED),
                      font({ size: 16 }),
                      frame({ maxWidth: Infinity, alignment: 'center' }),
                      padding({ vertical: 80, horizontal: 24 }),
                    ]}>
                    {emptyHint}
                  </UIText>
                ) : null}
              </VStack>
            ) : (
              shown.flatMap((m, index) => {
                const bubble = m.role === 'notice' ? (
                  <NoticeRow key={m.id} text={m.text} />
                ) : m.role === 'user' || m.linkedAgentReply ? (
                  <UserBubble attachmentMessage={m} key={m.id} text={m.text} images={m.images} scheme={scheme} handoff={m.agentHandoff}
                    directSelection={directSelection} showAgentCards={iPhoneCode} replyId={replyId(m)} replyToMessage={replyToMessage}
                    openReplySource={codeReply ? openReplySource : undefined} />
                ) : (
                  <VStack key={m.id} alignment="leading" spacing={12} modifiers={[fullWidthLeading]}>
                    <LucidBubble msg={m} dark={dark} onResend={onResend} onReview={onReview} directSelection={directSelection} replyId={replyId(m)} replyToMessage={replyToMessage}
                      activity={trailingActivity?.id === m.id ? 'detached' : 'inline'} aggregateRecovery={aggregateRecovery}
                      showAgentBubble={iPhoneCode && !!m.agentHandoff?.continuationOf} />
                    {m.progress && m.requestId ? <ProgressNotice progress={m.progress} requestId={m.requestId}
                      active={isActiveTurn(m)} readOnly={readOnly} dark={dark} /> : null}
                  </VStack>
                );
                const row = feature === 'code' ? (
                  <CodeTranscriptRow key={m.id} rowId={m.id} fade={index < earlierCount && !reduceMotion}>
                    {bubble}
                  </CodeTranscriptRow>
                ) : bubble;
                return m.id === gapRow && gapLabel && olderHistory ? [
                  <Button key="history-gap" label={gapLabel} onPress={olderHistory.load}
                    modifiers={[buttonStyle('borderless'), frame({ minHeight: 44 }), disabled(olderHistory.status === 'loading')]} />,
                  row,
                ] : [row];
              })
            )}
            {trailingActivity ? <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading, padding({ vertical: 3 })]}>
              <LucidBubble key={trailingActivity.id} msg={trailingActivity} dark={dark} activity="only" />
            </VStack> : null}
            {aggregateRecovery && !transcriptOverride && messages.some(isIncompleteReply) ? (
              <RNHostView matchContents><CodeHistoryRecovery refresh={historyRefresh} olderHistory={olderHistory} rows={transcript} scheme={scheme} /></RNHostView>
            ) : null}
            {showShell && !transcriptOverride && <ShellCommandResults shell={shell} />}
            {/* Reserves the room the composer + fabs float over — their measured height, so the
                newest message clears the fab column instead of hiding behind it. Doubles as the
                scroll target. It reaches the end of the scroll so the last bubble clears the composer.

                A real HStack, not a bare `Spacer` — SwiftUI's `Spacer` is a layout primitive, and
                `scrollPosition(id:)` resolves against identified *views* in the target layout. */}
            <HStack
              modifiers={[frame({ maxWidth: Infinity, height: bottomReserve }), id(BOTTOM_ID)]}>
              <Spacer />
            </HStack>
          </TranscriptStack>
        </ScrollView>
        </React.Profiler>
        {messages.length === 0 && !showShell && !transcriptOverride && emptyTip && !keyboardUp ? (
          <CodeEmptyState tip={emptyTip} scheme={scheme} topInset={topInset} gutter={gutter}
            bottomInset={readOnly ? 24 : composerHeight + aboveComposerHeight + liftInset + 24 + fabClearance} />
        ) : null}
        {/* The floating controls and composer lift together above the keyboard. Keep the
            composer mounted when it slides away so the draft and attachments survive. */}
        {readOnly ? null : (
          <ZStack
            alignment="bottom"
            modifiers={[
              frame({ maxWidth: Infinity }),
              padding({ bottom: liftInset }),
              animation(Animation.easeInOut({ duration: 0.25 }), liftInset),
            ]}>
            {/* Keep the composer mounted when the controls change arrangement so drafts and
                focus survive. Wide layouts retain the left controls in the margin. */}
            <VStack spacing={0}>
              {/* This reserve must compress before the input. A fixed height plus a queue,
                  attachment and multiline draft can exceed the keyboard-safe proposal. */}
              <Spacer minLength={0} modifiers={[frame({ maxHeight: fabClearance })]} />
              {directSelection ? <VStack spacing={0} modifiers={[
                padding({ horizontal: gutter }),
                frame({ maxWidth: Infinity, height: accessoryHidden ? 0 : undefined }),
                // A translated native Menu keeps the right tap target. Retain the strip's
                // disclosure state while hidden and latch its height for the transcript reserve.
                offset({ x: accessoryHidden ? windowWidth + 16 : 0 }),
                disabled(accessoryHidden),
                accessibilityHidden(accessoryHidden),
                animation(Animation.easeInOut({ duration: 0.22 }), accessoryHidden),
                onGeometryChange(({ height }) => {
                  if (!accessoryHidden) setAccessoryHeight(previous => Math.abs(previous - height) > 1 ? height : previous);
                }),
              ]}>{aboveComposer}</VStack> : null}
              <VStack
                spacing={0}
                modifiers={[
                  padding({ horizontal: gutter }),
                  frame({ maxWidth: Infinity, height: composerHidden ? 0 : undefined }),
                  offset({ y: composerHidden ? 180 : 0 }),
                  opacity(composerHidden ? 0 : 1),
                  disabled(composerHidden),
                  animation(Animation.easeInOut({ duration: 0.25 }), composerHidden),
                  // The other half of the reserve. Only latched while visible — a hidden composer
                  // measures 0, and letting that through would shrink the transcript's content height
                  // partway through the very scroll that hid it.
                  onGeometryChange(({ height }) => {
                    if (composerHidden || height < 1) return;
                    setComposerHeight((h) => (Math.abs(h - height) > 1 ? height : h));
                  }),
                ]}>
                {directSelection ? null : aboveComposer}
                {codeReply?.draft ? <RNHostView matchContents><CodeReplyDraftPreview reply={codeReply} /></RNHostView> : null}
                <LucidComposer
                  ref={composerRef}
                  disabled={editing}
                  placeholder={decisions.placeholder ?? placeholder ?? ''}
                  validateReply={codeReply?.prepare}
                  onSubmit={(text, images, later) => {
                    const reply = codeReply?.prepare(text);
                    return onSubmit?.(reply ? quoteCodeSelection(text, reply.selectedText) : decisions.prepare(text), images, later, reply);
                  }}
                  shell={shell}
                  steerTurnId={stoppableTurn(messages)?.requestId}
                  onSteer={onSteer && (async (text, expectedTurnId) => {
                    if (codeReply?.prepare(text)) throw new Error('Use Send to queue your tagged reply.');
                    await onSteer(text, expectedTurnId);
                  })}
                  onStop={sending && !stopInNavbar ? onStop : undefined}
                  onChangeText={onChangeText}
                  voice={voice}
                  voiceDismissButton={directSelection}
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
              </VStack>
            </VStack>
            <HStack
              alignment="bottom"
              modifiers={[
                frame({ maxWidth: Infinity }),
                padding({ horizontal: wide ? 0 : gutter }),
                offset({ y: wide ? 0 : -(aboveComposerHeight + (composerHidden ? 0 : composerHeight) + 12) }),
                animation(Animation.easeInOut({ duration: 0.25 }), composerHidden),
                accessibilityElement('contain'),
                accessibilityIdentifier('chat-floating-controls'),
                // Half of the transcript's end reserve. Guarded against no-op writes: geometry fires
                // on every layout pass, and an unconditional setState would re-render the transcript
                // each time. Unaffected by the x-hide, which offsets without changing layout.
                onGeometryChange(({ height }) => {
                  setFabStackHeight((h) => (Math.abs(h - height) > 1 ? height : h));
                }),
              ]}>
              {/* Silence on the left, sliding off the LEFT edge when the transcript scrolls —
                mirror of the session column's exit, so neither crosses the other on its way out. */}
              <FabStack
                spacing={12}
                alignment="center"
                modifiers={[
                  padding({ leading: 16 }),
                  offset({ x: fabHidden ? -FAB_HIDE_OFFSET : 0 }),
                  disabled(fabHidden),
                  animation(Animation.easeInOut({ duration: 0.22 }), fabHidden),
                ]}>
                <SilenceFab voiceOpen={!!voice?.open} />
                {directSelection && voice?.open ? (
                  <Button onPress={() => { showComposer(); voice.onClose(); }}
                    modifiers={[buttonStyle('plain'), accessibilityLabel('Close voice mode')]}>
                    <Image systemName="xmark" size={FAB_ICON_SIZE} color={ACCENT} modifiers={fabGlass()} />
                  </Button>
                ) : null}
                {showJumpToNewest ? <JumpToNewestFab endInView={compactIPhoneCode ? !hasNewer : endInView} onPress={scrollToBottom} /> : null}
              </FabStack>
              <Spacer />
              <SessionFabStack
                spacing={12}
                alignment="center"
                modifiers={[
                  padding({ trailing: 16 + (wide ? gutter : 0) }),
                  offset({
                    x: fabHidden ? sessionFabsWidth + 16 : 0,
                    y: wide ? -(composerHeight + aboveComposerHeight + BOTTOM_STACK_SPACING) : 0,
                  }),
                  disabled(fabHidden),
                  animation(Animation.easeInOut({ duration: 0.22 }), fabHidden),
                  onGeometryChange(({ width }) => {
                    setSessionFabsWidth((w) => (Math.abs(w - width) > 1 ? width : w));
                  }),
                ]}>
                {fab}
              </SessionFabStack>
            </HStack>
          </ZStack>
        )}
        {readOnly ? null : <DecisionDetails scheme={scheme} />}
      </ZStack>
      </DecisionProvider>
    </Host>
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
      <Pressable
        onPress={busy ? undefined : close}
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'center',
          padding: 22,
        }}>
        <Pressable
          onPress={() => {}}
          style={{
            backgroundColor: colors.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.border,
            padding: 18,
            gap: 12,
          }}>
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
            style={{
              color: fg,
              fontSize: 15,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}
          />
          {error ? <Text style={{ color: '#FF6B6B', fontSize: 13 }}>{error}</Text> : null}
          {busy && progress ? (
            <Text numberOfLines={4} style={{ color: MUTED, fontSize: 12, fontFamily: 'Menlo' }}>
              {progress.trim()}
            </Text>
          ) : null}
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: 18,
              marginTop: 2,
            }}>
            {busy ? <ActivityIndicator size="small" color={MUTED} /> : null}
            <Pressable onPress={close} disabled={busy} hitSlop={8}>
              <Text style={{ color: busy ? MUTED : ACCENT, fontSize: 16 }}>Cancel</Text>
            </Pressable>
            <Pressable onPress={start} disabled={busy || !url.trim()} hitSlop={8}>
              <Text
                style={{
                  color: busy || !url.trim() ? MUTED : ACCENT,
                  fontSize: 16,
                  fontWeight: '600',
                }}>
                Clone
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
