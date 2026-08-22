import * as React from 'react';
import {
  View,
  Text,
  Pressable,
  ActivityIndicator,
  Modal,
  TextInput,
  ScrollView as RNScrollView,
  useWindowDimensions,
  Keyboard,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { speakAloud, speakAndDiagnose, stopAloud, useAloudSpeaking } from '@/lib/voice/tts/speaker';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import {
  Host,
  ZStack,
  VStack,
  HStack,
  ScrollView,
  Image,
  Button,
  ContextMenu,
  ProgressView,
  RNHostView,
  Spacer,
  Text as UIText,
  useNativeState,
} from '@expo/ui/swift-ui';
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
  scrollTargetLayout,
  scrollPosition,
  id,
  shapes,
  contentShape,
  onTapGesture,
  onScrollPhaseChange,
  onGeometryChange,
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
} from '@/lib/ui/modifiers';
import type { WorkspaceMode } from '@lucidity/shared';
import { MarkdownView } from '@/components/native/MarkdownView';
import { ThinkingOrb, type OrbState } from '@/components/native/thinking-orb';
import {
  LucidComposer,
  type LucidComposerHandle,
  type ComposerVoice,
} from '@/components/native/LucidComposer';
import type { ModelRole } from '@/stores/daemonConfigStore';
import { useTabBarStore } from '@/stores/tabBarStore';
import { COLORS, ATTENTION_YELLOW } from '@/lib/theme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { ComposerImage } from '@/lib/imageAttachments';
import { scheduleOnUI } from 'react-native-worklets';

// Shared building blocks for the two Lucid surfaces — the Lucid pod (general chat)
// and the Code tab (repo coding). Kept in one place so bubbles, the thinking
// animation, the clone sheet, and the transcript+composer stack stay identical
// across both screens.

export const ACCENT = '#0A84FF';
export const MUTED = '#8E8E93';
// A session with an unseen finished reply. Re-exported from the theme rather than spelled out
// again here — the Activity bell wears the same yellow for the same reason, and two literals
// drift.
export const YELLOW = ATTENTION_YELLOW;
const ADDED_GREEN = '#30D158'; // diffstat +N — reads on both schemes, unlike the darker #34C759
const REMOVED_RED = '#FF453A'; // diffstat -N — deliberately NOT STOP_RED; nothing here is a control
const WARN = '#FF9F0A'; // amber — a cut-off/errored reply (never the loud red we used to flash)
const STOP_RED = '#FF3B30'; // the interrupt fab — the one destructive control in the column
// Understated glass bubble for the user's own messages — a translucent charcoal
// (light-gray in light mode) that lets the ambient field bleed through, instead of
// a loud saturated-blue fill that reads as a default-iMessage clone.
const BUBBLE = { light: '#EAEAEC', dark: '#2A2A2E' } as const;
const BUBBLE_FG = { light: '#1C1C1E', dark: '#FFFFFF' } as const;

const fullWidthLeading = frame({ maxWidth: Infinity, alignment: 'leading' });

// How much of a transcript we render. Every bubble expands into 10-40 native SwiftUI views, and
// a plain VStack builds all of them before first paint — so a long chat took seconds to open
// while a short one was instant. We render a window of the newest messages and grow it as the
// user scrolls back. `defaultScrollAnchor('bottom')` keeps the bottom edge fixed when the
// content size changes, so messages added above don't shift what's on screen.
const WINDOW_SIZE = 40;
const WINDOW_STEP = 50;
/** Grow the window once the user scrolls within this many points of the top. */
const LOAD_EARLIER_THRESHOLD = 600;

/** Glyph point size for the floating glass circles above the composer. */
export const FAB_ICON_SIZE = 24;
export const FAB_DIAMETER = 56;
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
/** What the transcript reserves at its end before the floating stack has been measured — roughly a
 *  composer plus one fab. The real value replaces it on the first layout pass. */
const BOTTOM_RESERVE_MIN = 154;
/** Breathing room between the newest message and the top of the fab column, so the bubble clears it
 *  rather than sitting flush against it. */
const BOTTOM_RESERVE_GAP = 12;
/** Gap between the fab column and the composer in the floating bottom stack. Named because the
 *  transcript's end reserve has to add it back when summing the two measured halves. */
const BOTTOM_STACK_SPACING = 12;
/** A faint disc drawn *behind* the glass so transcript text stops bleeding through the translucent
 *  platter — the "blocked text" that reads as garble under a clear fab. `background` applied after
 *  `glassEffect` lands at the very back of the fab's layer stack, so each circle still reads as
 *  glass, just less see-through. Tune the alpha on device: lower = clearer glass, higher = less
 *  bleed-through. */
export const FAB_SCRIM = { light: '#FFFFFF80', dark: '#00000099' } as const;
/** The circular liquid-glass platter every chat FAB sits on. A factory, not a shared array —
 *  each `Image` gets its own modifier list. Pass `scrim` (see FAB_SCRIM) to back the glass with a
 *  faint disc so text scrolling beneath doesn't garble through it. */
export const fabGlass = (diameter: number = FAB_DIAMETER, scrim?: string) => [
  frame({ width: diameter, height: diameter }),
  glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
  ...(scrim ? [background(scrim, shapes.circle())] : []),
];

/** The 1pt sentinel pinned below the transcript's bottom padding — the id a re-enabled
 *  scroll-to-bottom arrow would target. Anchoring is otherwise owned by `defaultScrollAnchor`. */
const BOTTOM_ID = 'transcript-bottom';

/** The counterpart sentinel at the head of the transcript. Exists only so `scrollPosition` has a
 *  second view to resolve to — see the note at its render site. */
const TOP_ID = 'transcript-top';

/** owner/name → name. The header (and the working accessory) show the short repo.
 *  (Param is `repoId`, not `id` — that name is taken by the scroll-target modifier above.) */
export function shortRepo(repoId: string): string {
  const i = repoId.lastIndexOf('/');
  return i >= 0 ? repoId.slice(i + 1) : repoId;
}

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
  return (
    <View style={{ alignItems: 'center' }}>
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

/** The branch a worktree-mode session commits onto. Mirrors the daemon's `sessionBranch()`
 *  (apps/daemon/src/coding/worktree.ts) — the two must agree or the subtitle lies. */
export function sessionBranchName(repoId: string): string {
  return `lucid/${repoId.replace(/[^A-Za-z0-9._-]/g, '-')}`;
}

/** How a repo's workspace reads in the nav subtitle: the branch Lucid commits onto, plus the name
 *  of the mode it runs in. The branch is unknown until the daemon answers `repos` (and on a
 *  detached HEAD it never arrives), so solo falls back to naming the checkout rather than
 *  guessing a branch.
 *
 *  The mode word here MUST be the same word the session menu puts on its radio rows — "solo" and
 *  "squad". This line used to say "in place" and "worktree" (the internal names for the same two
 *  modes), which left a first-time reader with two vocabularies and nothing connecting them. */
export function workspaceLabel(repoId: string, mode: WorkspaceMode, branch?: string): string {
  if (mode === 'in-place') return branch ? `${branch} · solo` : 'your checkout · solo';
  // Squad reads as an OUTCOME, not a location: every task here becomes its own worker and its own
  // PR. The per-worker branches are fleet/<repo>/<id>, so naming one branch would only mislead.
  return 'squad · a PR per task';
}

/** Added/removed line counts for a unified diff, the way `git diff --stat` counts them: the `+++`
 *  and `---` file headers are markers, not content, so they don't count. Everything else — context
 *  lines, `diff --git`, `@@` hunks — is neither. Counted on the FULL diff, before the display cap.
 *
 *  Parsed here rather than sent by the daemon: `code_result` only carries the diff string, and
 *  turns already in a transcript would show nothing if this depended on a new wire field. */
export function diffStat(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added++;
    else if (line.startsWith('-') && !line.startsWith('---')) removed++;
  }
  return { added, removed };
}

/** What a coding turn actually did with its diff. Worktree mode commits onto Lucid's own branch;
 *  in-place mode leaves the work uncommitted in the checkout for the user to commit deliberately
 *  (#128). Saying "committed" for both is the kind of lie that costs a `git reset` to discover. */
export function turnOutcome(mode: WorkspaceMode | undefined, branch?: string): string {
  if (mode === 'in-place')
    return branch ? `Left uncommitted on ${branch}` : 'Left uncommitted in your checkout';
  return branch ? `✓ committed to ${branch}` : '✓ committed';
}

/** The in-flight Lucid turn of a transcript, if any (drives both the composer's `sending`
 *  state and the working accessory). */
export function streamingTurnOf(messages: AskMessage[]): AskMessage | undefined {
  return messages.find((m) => m.role === 'lucid' && m.state === 'streaming');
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

// Original set, in the spirit of (not copied from) Claude Code's rotating spinner
// verbs — a plain "Thinking…" the whole time a turn is unpredictaby long reads as
// stuck; cycling a few playful words in Lucid's own voice feels alive instead.
export const THINKING_WORDS = [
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

export function useThinkingWord(active: boolean): string {
  const [word, setWord] = React.useState(
    () => THINKING_WORDS[Math.floor(Math.random() * THINKING_WORDS.length)]!
  );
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

/** Seconds a turn has been processing, ticking once a second while `active` and frozen the moment
 *  it settles — the Claude Code-style elapsed counter beside the thinking word / tool line (#287).
 *  Anchored to the first moment the turn went active (not the message's creation) so time it spent
 *  queued behind an earlier turn isn't counted as processing. */
export function useElapsedSeconds(active: boolean): number {
  const [secs, setSecs] = React.useState(0);
  React.useEffect(() => {
    if (!active) return;
    // A fresh bubble mounts at 0 and this fires once a second; the tick recomputes from a captured
    // start so a dropped frame can't make the counter drift.
    const startedAt = Date.now();
    const id = setInterval(() => setSecs(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, [active]);
  return secs;
}

/** `12s`, or `2m 05s` once a turn runs past a minute — coding turns can be long. */
export function formatElapsed(secs: number): string {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  return `${m}m ${String(secs % 60).padStart(2, '0')}s`;
}

/** How fast a streaming reply reveals: each frame shows a slice of the still-hidden backlog
 *  (ease-out — a big burst drains fast, a trickle shows a couple of chars), so the model's bursty
 *  token delivery reads as one continuous stream instead of the raw 25-step/sec staircase. */
const REVEAL_MIN_STEP = 2;
const REVEAL_DIVISOR = 5;

/**
 * Smoothly reveal `target` a frame at a time while a reply streams, decoupling the on-screen
 * cadence from the lumpy arrival of tokens. Only a reply that is already streaming when this bubble
 * mounts animates — a settled/historical bubble shows its full text at once, so reopening a
 * transcript never re-types it. Once the turn settles, the loop drains whatever is left, syncs the
 * final text exactly (covers onDone swapping in the full transcript), and stops.
 */
function useRevealedText(target: string, streaming: boolean): string {
  const animatedRef = React.useRef(streaming);
  const [shown, setShown] = React.useState(streaming ? '' : target);
  const shownRef = React.useRef(shown);
  const targetRef = React.useRef(target);
  const streamingRef = React.useRef(streaming);
  shownRef.current = shown;
  targetRef.current = target;
  streamingRef.current = streaming;

  // The animating reply: one rAF loop for its whole lifetime, driven off refs.
  React.useEffect(() => {
    if (!animatedRef.current) return;
    let raf = 0;
    const tick = () => {
      const t = targetRef.current;
      const s = shownRef.current;
      if (s.length < t.length) {
        const step = Math.max(REVEAL_MIN_STEP, Math.ceil((t.length - s.length) / REVEAL_DIVISOR));
        const next = t.slice(0, s.length + step);
        shownRef.current = next;
        setShown(next);
        raf = requestAnimationFrame(tick);
      } else if (streamingRef.current) {
        raf = requestAnimationFrame(tick); // caught up; keep the loop warm for more tokens
      } else if (s !== t) {
        shownRef.current = t; // settled: sync a trailing correction, then let the loop stop
        setShown(t);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // A non-animating bubble mirrors its target verbatim whenever it changes.
  React.useEffect(() => {
    if (animatedRef.current) return;
    if (shownRef.current !== target) {
      shownRef.current = target;
      setShown(target);
    }
  }, [target]);

  return shown;
}

/** A read-only sheet that renders a message as fully selectable text, so any word or line
 *  can be dragged out with the system callout (Copy / Look Up / Share). The long-press menu
 *  reserves the whole-bubble gesture, so this is how you grab just part of a reply. */
function SelectTextSheet({
  visible,
  text,
  dark,
  onClose,
}: {
  visible: boolean;
  text: string;
  dark: boolean;
  onClose: () => void;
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
              Select text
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
  dark,
  children,
}: {
  text: string;
  speakText?: string;
  dark: boolean;
  children: React.ReactNode;
}) {
  const speaking = useAloudSpeaking();
  const [selecting, setSelecting] = React.useState(false);
  if (!text) return <>{children}</>;
  return (
    <>
      <ContextMenu>
        <ContextMenu.Items>
          <Button
            systemImage="doc.on.doc"
            label="Copy"
            onPress={() => void Clipboard.setStringAsync(text)}
          />
          <Button
            systemImage="character.cursor.ibeam"
            label="Select Text"
            // Let the native context menu finish dismissing before presenting the RN modal;
            // presenting mid-dismiss can silently drop the sheet on iOS.
            onPress={() => setTimeout(() => setSelecting(true), 200)}
          />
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
        </ContextMenu.Items>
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
      </ContextMenu>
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
}: {
  text: string;
  images?: { uri: string }[];
  scheme: 'dark' | 'light';
}) {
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
      {images && images.length > 0 ? (
        // Echo the photos the user attached, above their text — a leading-aligned strip so the
        // thumbnails hug the left edge like the bubble. Local file uris (already downscaled).
        <HStack spacing={6} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          {images.map((img) => (
            <Image
              key={img.uri}
              uiImage={img.uri}
              modifiers={[
                resizable(),
                aspectRatio({ contentMode: 'fill' }),
                frame({ width: thumbSize, height: thumbSize }),
                clipShape('roundedRectangle', 14),
              ]}
            />
          ))}
        </HStack>
      ) : null}
      {text ? (
        <CopyContextMenu text={text} dark={scheme === 'dark'}>
          <UIText
            modifiers={[
              foregroundStyle(BUBBLE_FG[scheme]),
              font({ size: 16 }),
              padding({ horizontal: 15, vertical: 9 }),
              background(BUBBLE[scheme], shapes.roundedRectangle({ cornerRadius: 20 })),
              glassEffect({
                glass: { variant: 'regular' },
                shape: 'roundedRectangle',
                cornerRadius: 20,
              }),
            ]}>
            {text}
          </UIText>
        </CopyContextMenu>
      ) : null}
    </VStack>
  );
});

type ToolMark = { name: string; afterChars: number };
type Segment = { type: 'text'; text: string } | { type: 'tools'; names: string[] };

/** Interleave narration and tool calls in the order they actually happened. Only the Markdown
 *  export uses this now — it's the ground-truth record of the turn, so it keeps the ordering.
 *  The on-screen bubble deliberately doesn't: see {@link ToolLine}. */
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

/** Serialize a whole conversation to Markdown for export/debugging — roles as headers, tool
 *  calls interleaved at the offset they fired (more than the screen shows, which collapses them
 *  to a count), and the FULL diff for coding turns (not the on-screen 6000-char cap). Paste
 *  target is Claude Code, so keep it plain and complete: this is the ground-truth record. */
export function messagesToMarkdown(messages: AskMessage[]): string {
  const blocks: string[] = [];
  for (const msg of messages) {
    const hasTools = !!msg.tools && msg.tools.length > 0;
    // Skip an in-flight / cut-off placeholder with nothing to show yet.
    const inflightOrCutOff =
      msg.state === 'streaming' || msg.state === 'interrupted' || msg.state === 'incomplete';
    if (inflightOrCutOff && !msg.text && !hasTools) continue;

    // A seam, not a turn. Blocks are already joined by a rule below, so this is just the line
    // that says what the break was, and whoever pastes the log knows the halves were separate
    // threads.
    if (msg.role === 'notice') {
      blocks.push(`_${msg.text}_`);
      continue;
    }

    // No timestamp field on AskMessage, but ids are `u-`/`l-` + Date.now() → derive HH:MM.
    const t = new Date(Number(msg.id.slice(2)));
    const stamp = Number.isNaN(t.getTime())
      ? ''
      : ` · ${t.getHours().toString().padStart(2, '0')}:${t.getMinutes().toString().padStart(2, '0')}`;
    const lines: string[] = [msg.role === 'user' ? `## 🧑 You${stamp}` : `## 🤖 Lucid${stamp}`, ''];
    if (msg.state === 'error') lines.push('> ⚠️ error', '');
    else if (msg.state === 'interrupted' || msg.state === 'incomplete')
      lines.push('> ⚠️ reply was cut off before Lucid finished', '');
    if (msg.freshStart)
      lines.push('> ♻️ started a fresh thread — earlier context was unavailable', '');
    if (msg.movedFrom)
      lines.push(
        `> ↪ checkout had moved — ran on \`${msg.branch ?? 'live'}\`, not \`${msg.movedFrom}\``,
        ''
      );

    for (const seg of buildSegments(msg.text, msg.tools ?? [])) {
      if (seg.type === 'tools') {
        for (const name of seg.names) lines.push(`> 🔧 \`${name}\``);
        lines.push('');
      } else if (seg.text.trim()) {
        lines.push(seg.text.trim(), '');
      }
    }

    if (msg.diff !== undefined) {
      if (msg.diff.trim()) {
        lines.push(
          '```diff',
          msg.diff.trimEnd(),
          '```',
          '',
          `_${turnOutcome(msg.mode, msg.branch)}_`,
          ''
        );
      } else {
        lines.push('_No changes were needed._', '');
      }
    }
    if (msg.state === 'cancelled') lines.push('_(stopped)_', '');

    blocks.push(lines.join('\n').trimEnd());
  }
  return blocks.join('\n\n---\n\n');
}

/** Write the conversation Markdown to a temp .md file and open the native share sheet
 *  (AirDrop, Files, Mail, …). This is the reliable way to get a long transcript off the
 *  device — clipboard drops large text — e.g. AirDropped to a Mac to hand to Claude Code.
 *  No-op on an empty transcript or where sharing is unavailable. */
export async function shareConversation(messages: AskMessage[], name = 'lucid'): Promise<void> {
  const md = messagesToMarkdown(messages);
  if (!md || !(await Sharing.isAvailableAsync())) return;
  const safe = name.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '') || 'lucid';
  const uri = `${FileSystem.cacheDirectory}${safe}-conversation.md`;
  await FileSystem.writeAsStringAsync(uri, md);
  await Sharing.shareAsync(uri, {
    mimeType: 'text/markdown',
    UTI: 'net.daringfireball.markdown',
    dialogTitle: 'Share conversation',
  });
}

/** The status line for a turn that was interrupted, cut off, or errored. An 'interrupted' turn
 *  is actively recovering — the client is reconnecting and/or pulling the tail from the daemon's
 *  turn log — so it shows a live native spinner; once settled ('incomplete'/'error') it reads as
 *  a calm amber note, never the loud red failure text we used to flash. Any partial reply is
 *  rendered above it, unchanged. */
function TurnStatus({
  state,
  note,
  hasBody,
}: {
  state: AskMessage['state'];
  note?: string;
  hasBody: boolean;
}) {
  if (state === 'interrupted') {
    return (
      <HStack spacing={7} modifiers={[fullWidthLeading]}>
        <ProgressView />
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), fullWidthLeading]}>
          Reconnecting to finish Lucid’s reply…
        </UIText>
      </HStack>
    );
  }
  const text =
    state === 'error'
      ? note || 'Lucid ran into an error.'
      : hasBody
        ? 'This reply was cut off before Lucid finished.'
        : note || 'Lucid didn’t respond — is the daemon running on your computer?';
  return (
    <HStack spacing={7} modifiers={[fullWidthLeading]}>
      <Image systemName="exclamationmark.triangle.fill" size={13} color={WARN} />
      <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), fullWidthLeading]}>
        {text}
      </UIText>
    </HStack>
  );
}

/** Which orb animation fits what Lucid is doing this instant. A read/search tool in flight reads as
 *  `searching`; an edit/write/run tool as `solving`; prose streaming with no tool as `shaping`; and
 *  the bare pre-token wait (or anything unrecognised) as `working`. Chat only uses these four of the
 *  orb's six states — `listening`/`composing` belong to the voice surface. */
function orbStateForTurn(tools: ToolMark[] | undefined, hasText: boolean): OrbState {
  const last = tools && tools.length ? tools[tools.length - 1].name.toLowerCase() : '';
  if (last) {
    if (/read|grep|glob|search|fetch|list|explore|find|web|get|todo|ls/.test(last)) return 'searching';
    if (/edit|write|patch|apply|bash|notebook|create|delete|move|run|update|command|multi/.test(last))
      return 'solving';
    return 'working';
  }
  return hasText ? 'shaping' : 'working';
}

/** The live animated indicator that a turn is actively working — a Skia thinking-orb (jakubantalik's
 *  dotted "thought orb", ported to RN). It's a plain RN `<Canvas>`, so inside the chat's SwiftUI tree
 *  it has to be hosted through `RNHostView` (the same RN-in-SwiftUI bridge, not a straight swap for
 *  the old SF Symbol). `size` is the orb's tuned 20pt inline preset; the container box is squared to
 *  match so it lines up on the text baseline. Shared by the pre-first-token "Thinking…" line and the
 *  in-flight tool line so the motion never drops out mid-turn (#313). */
function WorkingGlyph({ size = 20, state = 'working' }: { size?: 64 | 20; state?: OrbState }) {
  return (
    <RNHostView matchContents>
      <ThinkingOrb state={state} size={size} theme="auto" />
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
  const rest = tools.length - 1;
  const label = working
    ? `${tools[tools.length - 1].name}…`
    : rest === 0
      ? `${tools[0].name} used`
      : `${tools[0].name} and ${rest} more tool${rest === 1 ? '' : 's'} used`;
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
  return (
    <UIText
      modifiers={[foregroundStyle(MUTED), font({ size: 12, design: 'monospaced' }), opacity(0.3)]}>
      {formatElapsed(secs)}
    </UIText>
  );
}

/** The frozen total a settled turn took, right-aligned and even fainter than the live counter — the
 *  ticking clock repurposed as a quiet footer once the reply lands, so a slow turn's cost is legible
 *  after the fact. Hidden on turns recovered after relaunch, which never ran the live counter so
 *  `secs` stays 0. */
function TotalElapsedLabel({ secs }: { secs: number }) {
  return (
    <HStack modifiers={[fullWidthLeading]}>
      <Spacer />
      <UIText
        modifiers={[foregroundStyle(MUTED), font({ size: 11, design: 'monospaced' }), opacity(0.28)]}>
        {formatElapsed(secs)}
      </UIText>
    </HStack>
  );
}

/** Disclosure for a coding turn's streamed working log (the long live narration the short summary
 *  replaces at settle — see AskMessage.log).
 *
 *  Expanded by default, both while streaming and after settle — the working log is the point of a
 *  coding turn, so it stays open in the transcript rather than folding into a "Show working" stub you
 *  have to hunt for.
 *
 *  A tap pins the state from then on — `override` outranks the default — so collapsing a noisy log
 *  sticks, and a log you opened stays open. */
function WorkingLog({ log, dark }: { log: string; dark: boolean }) {
  const [override, setOverride] = React.useState<boolean | null>(null);
  const open = override ?? true;
  return (
    <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading]}>
      <Button onPress={() => setOverride(!open)} modifiers={[buttonStyle('plain')]}>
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
function DiffBlock({ diff, dark }: { diff: string; dark: boolean }) {
  const [open, setOpen] = React.useState(false);
  const { added, removed } = React.useMemo(() => diffStat(diff), [diff]);
  // The cap applies to what we RENDER; the stat above it counted the whole diff.
  const shown = diff.length > 6000 ? diff.slice(0, 6000) + '\n…(truncated)' : diff;
  return (
    <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading]}>
      <Button onPress={() => setOpen((v) => !v)} modifiers={[buttonStyle('plain')]}>
        <HStack spacing={6}>
          <Image systemName={open ? 'chevron.down' : 'chevron.right'} size={11} color={MUTED} />
          <UIText
            modifiers={[
              foregroundStyle(ADDED_GREEN),
              font({ size: 13, design: 'monospaced' }),
            ]}>{`+${added}`}</UIText>
          <UIText
            modifiers={[
              foregroundStyle(REMOVED_RED),
              font({ size: 13, design: 'monospaced' }),
            ]}>{`-${removed}`}</UIText>
        </HStack>
      </Button>
      {open ? <MarkdownView content={'```diff\n' + shown + '\n```'} dark={dark} /> : null}
    </VStack>
  );
}

const LucidBubble = React.memo(function LucidBubble({
  msg,
  dark,
  onResend,
}: {
  msg: AskMessage;
  dark: boolean;
  onResend?: (lucidId: string) => void;
}) {
  const hasTools = !!msg.tools && msg.tools.length > 0;
  const hasBody = !!msg.text || hasTools;
  const working = msg.state === 'streaming';
  // A turn that ended abnormally (connection dropped, cut off, or a real error) — its partial
  // content is rendered normally (markdown), followed by a calm TurnStatus line.
  const abnormal =
    msg.state === 'interrupted' || msg.state === 'incomplete' || msg.state === 'error';
  // Once a turn has SETTLED as unrecoverable (auto-recovery gave up, or a real error), offer a
  // one-tap re-send of the prompt behind it. Not during 'interrupted' — that's still trying to
  // reconnect/recover on its own, so a manual resend would race it.
  const resendButton =
    (msg.state === 'incomplete' || msg.state === 'error') && !msg.resent && onResend ? (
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
  const copyText = msg.text.trim() ? msg.text : (msg.diff ?? '');
  const thinkingWord = useThinkingWord(working && !hasBody);
  // Seconds this turn has been processing — shown beside the thinking word and the live tool line.
  const elapsed = useElapsedSeconds(working);
  // Reveal the reply smoothly while it streams; settled bubbles show their full text at once.
  const revealed = useRevealedText(msg.text, working);

  // Typed while an earlier turn was still running and not yet sent (#317). Without its own line
  // this renders as a blank turn indistinguishable from one about to stream — the whole point is
  // that waiting is visible.
  if (msg.state === 'queued') {
    return (
      <HStack spacing={6} modifiers={[fullWidthLeading]}>
        <Image systemName="clock" size={13} color={MUTED} />
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 15 })]}>Queued</UIText>
        <Spacer />
      </HStack>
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
        <TurnStatus state={msg.state} note={msg.note} hasBody={false} />
        {resendButton}
      </VStack>
    );
  }
  if (working && !hasBody) {
    // Real animated icon: a native SF Symbol that shimmers via `variableColor`,
    // inline with the rotating word — no floating overlay to mis-align over the text.
    return (
      <HStack spacing={7} modifiers={[fullWidthLeading]}>
        <WorkingGlyph size={20} state={orbStateForTurn(msg.tools, false)} />
        <UIText
          modifiers={[foregroundStyle(MUTED), font({ size: 15 })]}>{`${thinkingWord}…`}</UIText>
        <Spacer />
        <ElapsedLabel secs={elapsed} />
      </HStack>
    );
  }

  return (
    <CopyContextMenu text={copyText} speakText={msg.text || undefined} dark={dark}>
      <VStack alignment="leading" spacing={6} modifiers={[fullWidthLeading]}>
        {msg.freshStart ? (
          // The daemon couldn't resume the prior session and answered fresh — this reply has no
          // memory of earlier turns. Say so plainly rather than let the context loss be silent.
          <UIText modifiers={[foregroundStyle('#FF9F0A'), font({ size: 12 }), fullWidthLeading]}>
            ♻︎ Couldn’t resume the earlier thread — answered from a fresh start (no memory of earlier
            messages).
          </UIText>
        ) : null}
        {msg.movedFrom ? (
          // The Mac's checkout had drifted off the branch the composer showed, so the turn ran
          // where the repo actually is now. A quiet heads-up — nothing was committed either way.
          <UIText modifiers={[foregroundStyle('#FF9F0A'), font({ size: 12 }), fullWidthLeading]}>
            ↪ Your checkout had moved — ran on {msg.branch ?? 'the live branch'}, not{' '}
            {msg.movedFrom}.
          </UIText>
        ) : null}
        {msg.text ? <MarkdownView content={revealed} dark={dark} /> : null}
        {/* A plain reply (no tools) still streaming reads as `shaping` — a small orb so a talking
            turn keeps a heartbeat while the prose fills in, gone the instant it settles. */}
        {working && !hasTools ? (
          <HStack modifiers={[fullWidthLeading]}>
            <WorkingGlyph size={20} state="shaping" />
          </HStack>
        ) : null}
        <ToolLine tools={msg.tools ?? []} working={working} elapsed={elapsed} />
        {msg.diff ? (
          <>
            <UIText modifiers={[foregroundStyle(ACCENT), font({ size: 12 }), fullWidthLeading]}>
              {msg.diff.trim() ? turnOutcome(msg.mode, msg.branch) : 'No changes were needed.'}
            </UIText>
            {msg.diff.trim() ? <DiffBlock diff={msg.diff} dark={dark} /> : null}
          </>
        ) : null}
        {msg.log ? <WorkingLog log={msg.log} dark={dark} /> : null}
        {abnormal ? <TurnStatus state={msg.state} note={msg.note} hasBody /> : null}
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

/** A short teaching note above an empty transcript: what mode this session runs in, what that
 *  means for the user's files, and the one tap that changes it. Shown only while there's nothing
 *  else to read, and gone the moment the conversation starts — so it costs a first-timer a glance
 *  and costs everyone else nothing. */
export type EmptyNote = {
  title: string;
  body: string;
  /** Omit when the mode can't be switched (the Mac never offered the choice). */
  action?: { label: string; onPress: () => void };
};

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

/** A floating stop button that surfaces only while a reply is being read aloud, so the speech can
 *  be silenced with a single tap instead of long-pressing the bubble to reach the menu's Stop. Same
 *  glass platter as the other chat fabs; it unmounts the instant speech ends. The context-menu Stop
 *  item stays too — this is an additional shortcut, not a replacement. */
/**
 * The left-hand fab column: the two ways to interrupt Lucid, kept away from the session controls on
 * the right so "make it stop" is never mixed in with "switch repo" or "clear chat".
 *
 * Silence at the bottom, nearest the thumb, and stop-the-reply above it — the same order and glass
 * as the right column. Both matter most in a voice session, where the composer is a bare waveform
 * with no controls of its own (#316) and there'd otherwise be no way to cut a reply short.
 *
 * The speaker fab stays PUT for the whole session rather than appearing only mid-speech: a button
 * that pops in exactly when you need it is a moving target, and this one is worth being able to hit
 * without looking. Muted when there's nothing to silence — tapping then is a harmless no-op.
 */
function SilenceFab({ scheme, voiceOpen }: { scheme: 'dark' | 'light'; voiceOpen: boolean }) {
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
        modifiers={fabGlass(FAB_DIAMETER, FAB_SCRIM[scheme])}
      />
    </Button>
  );
}

/**
 * Cut a streaming reply short — red, because it's the one destructive control in the column.
 *
 * **This is now the keyboard-up fallback, not the primary stop.** Stop lives on the tab bar's Lucid
 * capsule (`stores/chatStopStore.ts`), which is out of the transcript entirely — as a fab it sat in
 * the left thumb arc directly over the scroll surface, so swiping back through history cancelled
 * turns by accident. That is the same failure mode as the centred version this replaced, one column
 * to the left: a stray tap killing a turn is what got the centred one moved during #317 testing.
 *
 * It can't go away completely, though. The tab bar is an RN view pinned to `bottom: 0` with no
 * keyboard avoidance, so the keys cover it — while the keyboard is up the capsule is unreachable
 * and this column, which rides above the keys, is the only place a stop can live. Hence
 * `canStop={sending && keyboardUp}`: exactly the window where the bar can't be touched. Nothing
 * moves mid-turn from the user's side, because the keyboard going up or down is their own doing.
 *
 * The composer's send button can't share this job: `disabled` is what turned send into Stop, and it
 * also blocks submit — so send-as-Stop would mean nothing could ever be queued.
 */
function StopReplyFab({
  scheme,
  canStop,
  onStop,
}: {
  scheme: 'dark' | 'light';
  canStop: boolean;
  onStop?: () => void;
}) {
  if (!canStop || !onStop) return null;
  return (
    <Button onPress={() => onStop()} modifiers={[buttonStyle('plain')]}>
      <Image
        systemName="stop.fill"
        size={FAB_ICON_SIZE}
        color={STOP_RED}
        modifiers={fabGlass(FAB_DIAMETER, FAB_SCRIM[scheme])}
      />
    </Button>
  );
}

/**
 * Jump back to the newest message (GH #116) — WITHOUT opening the keyboard, which is what a
 * transcript tap does.
 *
 * A full-size peer in the left column, directly above stop. It used to be a smaller circle floated
 * on its own in the middle of the ZStack, which put it squarely over the composer whenever the
 * keyboard was up: the composer rides above the keys, the arrow's own bottom padding didn't, and the
 * two landed on each other. Sharing the interrupt column means one thing owns that geometry.
 *
 * Unmounts once the end of the transcript is in view (see AT_END_SLACK) rather than fading in place
 * — the same self-gating the other two fabs in this column do, and it keeps the column from
 * reserving room for a control that has nothing to offer.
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
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <Image
        systemName="arrow.down"
        size={FAB_ICON_SIZE}
        color={ACCENT}
        modifiers={fabGlass(FAB_DIAMETER, FAB_SCRIM[scheme])}
      />
    </Button>
  );
}

/** The prompt behind a lucid turn: the user message immediately before it, which is how
 *  `runTurn` appends the pair. Falls back to a placeholder rather than an empty row. */
function promptFor(messages: AskMessage[], lucidId: string): string {
  const at = messages.findIndex((m) => m.id === lucidId);
  const prev = at > 0 ? messages[at - 1] : undefined;
  return prev?.role === 'user' && prev.text.trim() ? prev.text.trim() : 'Photo';
}

/**
 * What Lucid is working through, when there's more than one thing (#317). Only appears once
 * something is actually queued — with a single turn the transcript already says everything, and a
 * permanent status bar would be noise.
 *
 * Collapsed it's a glass capsule with the depth; tapped it lists the work in order, the running
 * turn as 1. Queued rows can be dropped before they run; the running one can't — that's Stop, and
 * it lives in the fab column.
 *
 * Rendered inside the composer's wrapper, which is load-bearing: it rides the keyboard, slides
 * away on scroll, and is picked up by the bottom-reserve measurement for free, so the newest
 * message still clears it.
 */
function QueueStrip({
  messages,
  scheme,
  onDrop,
}: {
  messages: AskMessage[];
  scheme: 'dark' | 'light';
  onDrop?: (lucidId: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const queued = messages.filter((m) => m.role === 'lucid' && m.state === 'queued');
  const running = streamingTurnOf(messages);
  // Collapse as the queue drains, so it can't be left open over a single remaining turn.
  React.useEffect(() => {
    if (!queued.length) setOpen(false);
  }, [queued.length]);
  if (!queued.length) return null;

  const rows: { key: string; label: string; live: boolean }[] = [
    ...(running ? [{ key: running.id, label: promptFor(messages, running.id), live: true }] : []),
    ...queued.map((m) => ({ key: m.id, label: promptFor(messages, m.id), live: false })),
  ];

  return (
    <VStack
      spacing={0}
      modifiers={[
        frame({ maxWidth: Infinity }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 18 }),
        background(FAB_SCRIM[scheme], shapes.roundedRectangle({ cornerRadius: 18 })),
      ]}>
      {/* The whole capsule is the toggle — contentShape so the padding counts, not just the text. */}
      <HStack
        spacing={8}
        modifiers={[
          frame({ maxWidth: Infinity }),
          padding({ horizontal: 14, vertical: 10 }),
          contentShape(shapes.rectangle()),
          onTapGesture(() => setOpen((v) => !v)),
        ]}>
        <Image systemName="list.bullet" size={13} color={ACCENT} />
        <UIText modifiers={[font({ size: 13 }), foregroundStyle(ACCENT)]}>
          {queued.length === 1 ? '1 queued' : `${queued.length} queued`}
        </UIText>
        <Spacer />
        <Image systemName={open ? 'chevron.down' : 'chevron.up'} size={12} color={MUTED} />
      </HStack>
      {open ? (
        <VStack
          spacing={8}
          modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 14, bottom: 12 })]}>
          {rows.map((row, i) => (
            <HStack key={row.key} spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
              <UIText modifiers={[font({ size: 13 }), foregroundStyle(row.live ? ACCENT : MUTED)]}>
                {`${i + 1}.`}
              </UIText>
              <UIText
                modifiers={[
                  font({ size: 13 }),
                  foregroundStyle(row.live ? COLORS[scheme].foreground : MUTED),
                  lineLimit(1),
                ]}>
                {row.label}
              </UIText>
              <Spacer />
              {/* Only what hasn't started can be dropped. Stopping the live one is the red fab. */}
              {row.live ? (
                <UIText modifiers={[font({ size: 12 }), foregroundStyle(ACCENT)]}>Working</UIText>
              ) : (
                <Button onPress={() => onDrop?.(row.key)} modifiers={[buttonStyle('plain')]}>
                  <Image systemName="xmark.circle.fill" size={16} color={MUTED} />
                </Button>
              )}
            </HStack>
          ))}
        </VStack>
      ) : null}
    </VStack>
  );
}

/**
 * The transcript + pinned composer, shared by both Lucid surfaces. A ZStack floats
 * the translucent glass composer over the scroll content; SwiftUI keyboard-avoidance
 * lifts it above the keyboard natively. On an empty transcript, `suggestions` (if any)
 * render as glass pills that prefill the composer on tap.
 */
export function ChatSurface({
  messages,
  emptyHint,
  emptyNote,
  placeholder,
  onSubmit,
  onStop,
  onChangeText,
  sending,
  onDropQueued,
  onResend,
  composerRef,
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
}: {
  messages: AskMessage[];
  emptyHint: string;
  /** Teaching note above `emptyHint` on an empty transcript. Absent → nothing to teach. */
  emptyNote?: EmptyNote;
  /** Required unless `readOnly` — there's no composer to place it in. */
  placeholder?: string;
  onSubmit?: (text: string, images?: ComposerImage[]) => void;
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
  onDropQueued?: (lucidId: string) => void;
  /** Voice-mode wiring, supplied only by the Ask Lucid pod (#290). Absent → text-only. */
  voice?: ComposerVoice;
  /** Re-send the prompt behind a settled cut-off/errored reply. Wired per-surface (the screen
   *  knows its session); absent → no Resend affordance. */
  onResend?: (lucidId: string) => void;
  composerRef?: React.RefObject<LucidComposerHandle | null>;
  /** Which model/effort pair the composer's pill edits — `code` on the Code tab, `chat`
   *  (default) for Ask Lucid. */
  composerRole?: ModelRole;
  scheme: 'dark' | 'light';
  dark: boolean;
  suggestions?: Suggestion[];
  /** One or more SwiftUI `Menu`s (no Host — they render inside this surface's Host) floated just
   *  above the composer on the right, so they ride up with the keyboard. Several stack into a
   *  column, last one nearest the composer. */
  fab?: React.ReactNode;
  /** SwiftUI @expo/ui content ONLY (renders inside this surface's Host, like `fab` and the
   *  suggestion pills — no RN nodes, no inner Host). When set it REPLACES the messages/suggestions
   *  block; the composer, fabs, keyboard, and bottom reserve are untouched. The Fleet board rides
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
  // While scrolling up through history the full-width composer slides away so the transcript
  // gets the full page. It can never get stuck hidden: tapping anywhere in the transcript brings
  // it straight back (and opens the keyboard), and it also auto-returns whenever the
  // bottom-anchored scroll settles back at the latest message. The session fabs stay visible at
  // all times.
  const [composerHidden, setComposerHidden] = React.useState(false);
  // The session fabs slide fully off the right edge while the transcript is being actively
  // scrolled, and snap back the instant it settles. Unlike `composerHidden` this is keyed purely
  // on scroll PHASE, not on being near the bottom — so it can never get stuck hidden: any idle
  // settle (even scrolled far up) returns them. It only ever translates + `disabled`s the column,
  // never fades it, because opacity/scaleEffect on a SwiftUI Menu breaks its tap target.
  const [fabHidden, setFabHidden] = React.useState(false);
  // The floating bottom stack, measured rather than assumed, so the transcript can reserve exactly
  // what it covers and the newest message always clears the fab column. A fixed guess can't work:
  // the Ask pod floats one fab, the Code tab three, and the interrupt column comes and goes
  // mid-conversation — and since user bubbles are right-aligned they land squarely under the fabs.
  //
  // Measured as two parts, not one, because the composer collapses to nothing while hidden. Summing
  // a latched composer height keeps the reserve constant through a hide/show, instead of resizing
  // the transcript's content underneath an in-progress scroll. No feedback loop either way: the
  // reserve lives in the ScrollView's content and these views are its siblings in the ZStack.
  const [fabStackHeight, setFabStackHeight] = React.useState(FAB_DIAMETER);
  const [composerHeight, setComposerHeight] = React.useState(BOTTOM_RESERVE_MIN - FAB_DIAMETER);

  // The composer + fabs float a bar's-height above the bottom while the keyboard is down, and ride
  // flush above the keys while it's up (the keyboard covers the bar — see `bottomInset`). We watch
  // the keyboard ourselves because SwiftUI owns the avoidance and won't surface it to RN; the
  // `will` events lead the animation, so the lift eases out in step with the keys rising.
  const [keyboardUp, setKeyboardUp] = React.useState(false);
  React.useEffect(() => {
    if (!bottomInset) return; // only the bar-docked surfaces (the chat) care
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [bottomInset]);
  const liftInset = keyboardUp ? 0 : bottomInset;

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
        fabStackHeight + composerHeight + BOTTOM_STACK_SPACING + BOTTOM_RESERVE_GAP
      ) + bottomInset;
  // Focusing the composer straight from the transcript tap handler races its own re-render: the
  // field still carries `disabled(true)` at that instant, and SwiftUI drops a focus on a disabled
  // TextField — which is why the keyboard only came up on some taps. Instead the tap records
  // intent, and we focus once the un-disabled props have actually reached the native view.
  const focusOnReveal = React.useRef(false);
  React.useEffect(() => {
    if (composerHidden || !focusOnReveal.current) return;
    focusOnReveal.current = false;
    const raf = requestAnimationFrame(() => composerRef?.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [composerHidden, composerRef]);

  // Drives the jump-to-newest fab: is the tail of the transcript on screen? Deliberately NOT
  // `composerHidden`, which a transcript tap clears while the user is still scrolled far up — the
  // arrow has to survive that. Starts true so a freshly mounted (bottom-anchored) transcript doesn't
  // flash it.
  const [endInView, setEndInView] = React.useState(true);
  // Writing this native state scrolls the SwiftUI ScrollView to the view carrying that `id()`,
  // via the `scrollPosition(scrollTarget, { anchor: 'bottom' })` binding on the ScrollView below.
  const scrollTarget = useNativeState<string | null>(null);
  // `scheduleOnUI` hops the write to the UI runtime, which is what @expo/ui's docs ask for (a
  // JS-thread write still scrolls, but trips Main Thread Checker). The null-then-rearm across a
  // frame is the part that matters: a write only scrolls when the value CHANGES, and the two
  // halves in a single tick would coalesce into one no-op. What makes the change real is TOP_ID —
  // without a second scroll target the binding never holds anything but BOTTOM_ID. See #116.
  const scrollToBottom = React.useCallback(() => {
    scheduleOnUI(() => {
      'worklet';
      scrollTarget.value = null;
    });
    requestAnimationFrame(() => {
      scheduleOnUI(() => {
        'worklet';
        scrollTarget.value = BOTTOM_ID;
      });
    });
  }, [scrollTarget]);

  // Only the newest `limit` messages are rendered; scrolling near the top grows the window.
  // Everything is already in memory, so growing it is instant — no spinner, no fetch.
  const [limit, setLimit] = React.useState(WINDOW_SIZE);
  const growingRef = React.useRef(false);

  // The Code tab reuses this component across repos, so a session swap must re-window to the
  // newest messages. Resetting in an effect would first commit one oversized window (the old
  // limit against the new transcript) — the exact mount cost we're removing. Adjusting state
  // during render makes React re-run this function before it renders any children.
  const sessionKey = messages[0]?.id ?? '';
  const [windowedSession, setWindowedSession] = React.useState(sessionKey);
  if (windowedSession !== sessionKey) {
    setWindowedSession(sessionKey);
    setLimit(WINDOW_SIZE);
    growingRef.current = false;
    // The new transcript opens at its end (`defaultScrollAnchor('bottom')`), so a stale "scrolled
    // up" from the session you just left would otherwise strand the jump-to-newest fab on screen
    // until the next scroll.
    setEndInView(true);
  }

  const shown = messages.length > limit ? messages.slice(-limit) : messages;

  // The native scroll callback must stay identity-stable, so it reads live values off refs
  // rather than closing over them.
  const limitRef = React.useRef(limit);
  const totalRef = React.useRef(messages.length);
  limitRef.current = limit;
  totalRef.current = messages.length;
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

  const onScroll = React.useCallback(
    (
      phase: 'idle' | 'tracking' | 'interacting' | 'animating' | 'decelerating',
      geo: { contentOffsetY: number; contentHeight: number; containerHeight: number }
    ) => {
      // The fabs hide on any *user-driven* scroll motion and return on `idle`. `animating` is a
      // programmatic scroll (e.g. the bottom anchor pinning a new message), so it must NOT hide
      // them — otherwise every incoming reply would flick them away.
      const scrolling =
        phase === 'tracking' || phase === 'interacting' || phase === 'decelerating';
      setFabHidden(scrolling);
      // The tab bar goes with them, the way iOS 26 minimizes a native one under a moving scroll
      // view. Only from a surface actually docked under the bar (`bottomInset`) — the read-only
      // transcript sheet is presented over it and has no business moving it.
      if (barDockedRef.current) useTabBarStore.getState().setHidden(scrolling);

      const remaining = geo.contentHeight - geo.containerHeight - geo.contentOffsetY;
      // The composer returns only right at the end, and only on a settled scroll.
      const nearBottom = remaining <= 48;
      if (phase === 'idle') {
        if (nearBottom) setComposerHidden(false);
      } else if (!nearBottom) {
        setComposerHidden(true);
      }

      // The arrow's band is far wider (AT_END_SLACK) and it goes on ANY phase, so dragging into the
      // last section drops it there and then instead of leaving it hovering over the final bubble.
      // It only comes BACK on a user-driven phase: a settled scroll that isn't near the end is also
      // what mount looks like — one `idle` at offset 0, fired before `defaultScrollAnchor('bottom')`
      // lands — and trusting that showed the arrow on a transcript already at its end.
      if (remaining <= AT_END_SLACK) setEndInView(true);
      else if (scrolling) setEndInView(false);

      // Reveal older messages before the user reaches the very top, so the window grows
      // beneath the scroll rather than after it bottoms out against it. The bottom anchor
      // absorbs the inserted height, so the rows under the finger stay put.
      if (
        geo.contentOffsetY < LOAD_EARLIER_THRESHOLD &&
        !growingRef.current &&
        limitRef.current < totalRef.current
      ) {
        growingRef.current = true;
        setLimit((n) => Math.min(n + WINDOW_STEP, totalRef.current));
      }
    },
    []
  );

  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // On a wide iPad canvas, inset the transcript and composer into a centered readable column
  // rather than letting text, diffs, and the input run the full ~1366pt width. `gutter` is the
  // symmetric side inset that centers a READABLE_CONTENT_WIDTH column; it's 0 on a phone (and on
  // a narrow Split View tile, where useIsLargeScreen() is false), so this is a no-op there.
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <ZStack alignment="bottom" modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
        {/* This modifier list must keep the SAME LENGTH for the surface's whole life. A modifier
            that spreads in and out rebuilds the ScrollView on the SwiftUI side, and an `RNHostView`
            anywhere below it does not survive that rebuild — it comes back with no RN content and
            no error. That is what emptied the Squad board whenever `transcriptOverride` arrived
            after mount (`modeFor` flips in-place → worktree on store hydration and again when the
            daemon's repo list says `allowInPlace: false`). Values may change freely; the shape
            may not. Gate on a view, never on the array. */}
        <ScrollView
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity }),
            // Chat reads bottom-up (newest by the composer); the Fleet board reads top-down (status
            // groups from the top), so a short/empty board sits up top instead of floating low.
            defaultScrollAnchor(transcriptOverride ? 'top' : 'bottom'),
            scrollDismissesKeyboard('interactively'),
            onScrollPhaseChange(onScroll),
            // Bottom-anchored so it agrees with `defaultScrollAnchor('bottom')` rather than fighting
            // it (GH #116). Unconditional per the note above. It costs the board nothing: the
            // binding holds null until the jump-to-newest arrow writes it, and that arrow is the
            // thing gated to chat now — so the board's 'top' anchor has nothing to fight.
            scrollPosition(scrollTarget, { anchor: 'bottom' }),
          ]}>
          {/* `scrollTargetLayout` registers this stack's children as scroll targets; only the
              trailing Spacer carries an `id()`, so no per-message ids and no extra view per bubble. */}
          <VStack
            spacing={12}
            alignment="leading"
            modifiers={[
              frame({ maxWidth: Infinity }),
              padding({ horizontal: 16 + gutter, top: topInset + 16 }),
              scrollTargetLayout(),
              // Without this the tap only lands on the bubbles themselves — the gaps between them
              // and the tall reserved band below the last message (what the composer floats over)
              // are transparent and swallow the tap. A rectangle hit-shape makes the whole column
              // tappable, so tapping *anywhere* in the transcript brings the composer back and
              // opens the keyboard (deferred focus via `focusOnReveal`, see above).
              contentShape(shapes.rectangle()),
              onTapGesture(() => {
                // While a voice session is open this tap is the cancel gesture (#316) — the session
                // has no buttons, so tapping off the waveform is the only way out. Deliberately not
                // also revealing the composer/keyboard: you asked to leave voice, not to type.
                if (voice?.open) {
                  voice.onClose();
                  return;
                }
                focusOnReveal.current = true;
                setComposerHidden(false);
              }),
            ]}>
            {/* Second scroll target, and the reason the arrow works at all (GH #116).
                `scrollPosition(id:)` only scrolls when the bound value CHANGES, and it resolves
                against the identified views in the target layout. With the bottom sentinel as the
                ONLY id, the binding latched to it permanently, so writing BOTTOM_ID wrote the value
                it already held — a no-op, which is exactly what a dead arrow looks like. A second
                id gives it something else to resolve to while scrolled up, so the write is a real
                change. 1pt and empty: cheaper than putting an id on every bubble. */}
            <HStack modifiers={[frame({ maxWidth: Infinity, height: 1 }), id(TOP_ID)]}>
              <Spacer />
            </HStack>
            {transcriptOverride ? (
              transcriptOverride
            ) : messages.length === 0 ? (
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
                ) : (
                  <UIText
                    modifiers={[
                      foregroundStyle(MUTED),
                      font({ size: 16 }),
                      frame({ maxWidth: Infinity, alignment: 'center' }),
                      padding({ vertical: 80, horizontal: 24 }),
                    ]}>
                    {emptyHint}
                  </UIText>
                )}
              </VStack>
            ) : (
              shown.map((m) =>
                m.role === 'notice' ? (
                  <NoticeRow key={m.id} text={m.text} />
                ) : m.role === 'user' ? (
                  <UserBubble key={m.id} text={m.text} images={m.images} scheme={scheme} />
                ) : (
                  <LucidBubble key={m.id} msg={m} dark={dark} onResend={onResend} />
                )
              )
            )}
            {/* Reserves the room the composer + fabs float over — their measured height, so the
                newest message clears the fab column instead of hiding behind it. Doubles as the
                scroll target:
                anchoring THIS to the container's bottom lands on the true end of the scroll. An id
                on the last bubble instead would park it under the composer.

                A real HStack, not a bare `Spacer` — SwiftUI's `Spacer` is a layout primitive, and
                `scrollPosition(id:)` resolves against identified *views* in the target layout. */}
            <HStack
              modifiers={[frame({ maxWidth: Infinity, height: bottomReserve }), id(BOTTOM_ID)]}>
              <Spacer />
            </HStack>
          </VStack>
        </ScrollView>
        {/* FAB row + composer, bottom-anchored so SwiftUI lifts them together above the keyboard.
            While scrolling history the full composer slides down + fades; it's never fully gone and
            can't get stuck hidden because tapping anywhere in the transcript brings it straight
            back (see the `onTapGesture` above). */}
        {readOnly ? null : (
          <VStack
            spacing={12}
            alignment="trailing"
            modifiers={[
              frame({ maxWidth: Infinity }),
              // Lift the whole column clear of the floating bar; eases to 0 as the keyboard rises so
              // it never floats a gap above the keys. `bottom` composes with SwiftUI's own keyboard
              // avoidance — down: bar-height above the edge; up: flush above the keyboard.
              padding({ horizontal: gutter, bottom: liftInset }),
              animation(Animation.easeInOut({ duration: 0.25 }), liftInset),
            ]}>
            {/* A right-aligned column holding the caller's session fabs. While the transcript is being
              scrolled it slides fully off the right edge (`FAB_HIDE_OFFSET`) and returns the moment
              the scroll settles, so it's out of the way of content but never permanently in it.
              Two hard-won rules from the reverted first attempt (see `fabHidden`):
                • Translate, don't fade. `.offset` moves the pixels; opacity/scaleEffect on a Menu
                  misaligns its tap region and drops taps through to the composer behind.
                • `.offset` keeps the hit-frame at the original slot, so a slid-away fab would still
                  catch taps over the transcript — `disabled(fabHidden)` is what removes it. */}
            {/* One row, three slots — silence left, stop-the-reply centre, session fabs right — so
              they hide together and are measured together. Bottom-aligned: the stacks are
              different heights, and what has to line up is their lowest circle, not their tops. */}
            <HStack
              alignment="bottom"
              modifiers={[
                frame({ maxWidth: Infinity }),
                // Half of the transcript's end reserve. Guarded against no-op writes: geometry fires
                // on every layout pass, and an unconditional setState would re-render the transcript
                // each time. Unaffected by the x-hide, which offsets without changing layout.
                onGeometryChange(({ height }) => {
                  setFabStackHeight((h) => (Math.abs(h - height) > 1 ? height : h));
                }),
              ]}>
              {/* Silence on the left, sliding off the LEFT edge when the transcript scrolls —
                mirror of the session column's exit, so neither crosses the other on its way out. */}
              <VStack
                spacing={12}
                alignment="leading"
                modifiers={[
                  padding({ leading: 16 }),
                  offset({ x: fabHidden ? -FAB_HIDE_OFFSET : 0 }),
                  disabled(fabHidden),
                  animation(Animation.easeInOut({ duration: 0.22 }), fabHidden),
                ]}>
                <SilenceFab scheme={scheme} voiceOpen={!!voice?.open} />
                {/* Between silence and stop: it comes and goes with the scroll, so it doesn't get
                  the thumb's spot, and each of the three unmounts when it has nothing to do — so
                  whatever IS live sits nearest the thumb. */}
                {/* Chat only. The board is top-anchored and has no "newest" to jump to, and this
                    is where that gate belongs — it used to live on the ScrollView's modifier list,
                    which is exactly the thing that must not change shape (see the note there). */}
                {transcriptOverride ? null : (
                  <JumpToNewestFab scheme={scheme} endInView={endInView} onPress={scrollToBottom} />
                )}
                {/* Below the rest, so the most urgent control is nearest the thumb. Only while the
                  keyboard is up — the tab bar carries stop the rest of the time; see the fab's
                  own note. */}
                <StopReplyFab scheme={scheme} canStop={sending && keyboardUp} onStop={onStop} />
              </VStack>
              <Spacer />
              <VStack
                spacing={12}
                alignment="trailing"
                modifiers={[
                  padding({ trailing: 16 }),
                  offset({ x: fabHidden ? FAB_HIDE_OFFSET : 0 }),
                  disabled(fabHidden),
                  animation(Animation.easeInOut({ duration: 0.22 }), fabHidden),
                ]}>
                {/* The caller's fabs, full-opacity and directly tappable. The scrim disc behind each
                  glass circle (see FAB_SCRIM) is what stops the transcript bleeding through — an
                  earlier `scaleEffect`/`opacity` fade keyed on the at-the-end signal also dimmed them
                  while scrolled up, but that signal only ever fed the hidden arrow and stuck `false`
                  (so they read as permanently faded), and `scaleEffect` on a Menu label misaligned
                  its tap region, dropping taps through to the composer behind. */}
                {fab}
              </VStack>
            </HStack>
            {/* The real composer stays mounted (drafts survive) but slides down + fades while
              scrolling history. `.offset` keeps the original hit-frame, so `disabled` is what
              stops a hidden composer invisibly focusing.

              The collapsing height is what `.offset` alone can't do: offset moves pixels but keeps
              the layout slot, so a faded-out composer still held the fab column ~100pt up the
              screen with nothing under it. Zeroing the frame drops the fabs to the bottom edge with
              it, and they animate down together. */}
            <VStack
              modifiers={[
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
              {/* Never disabled while a reply streams (#317). It can't be: `disabled` makes the
                send button behave as Stop, and if send were Stop until something is queued then
                nothing could ever be queued in the first place. Send always sends; stop is the red
                fab in the interrupt column, well away from where your thumb lands after sending. */}
              <QueueStrip messages={messages} scheme={scheme} onDrop={onDropQueued} />
              <LucidComposer
                ref={composerRef!}
                placeholder={placeholder ?? ''}
                onSubmit={onSubmit ?? (() => {})}
                onChangeText={onChangeText}
                voice={voice}
                role={composerRole}
              />
            </VStack>
          </VStack>
        )}
        {/* The jump-to-newest arrow used to float here, on its own in the middle of the ZStack. It
            now rides in the left fab column (see <JumpToNewestFab>): floated separately it sat over
            the composer whenever the keyboard was up — the composer rises with the keys, this
            didn't — and it kept its own copy of the bar-lift geometry to do it. */}
      </ZStack>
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
