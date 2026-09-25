import * as React from 'react';
import { Alert, useWindowDimensions } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import type { WorkspaceMode } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { transcriptMessages } from '@/lib/chat-transcript';
import { ATTENTION_YELLOW } from '@/lib/theme';
import { useChromeInsets } from '@/components/tabbar/chrome';
import { CODE_CONTENT_WIDTH, useIsLargeScreen } from '@/lib/responsive';

/**
 * The platform-neutral half of the Lucid chat surface.
 *
 * Everything here is arithmetic, strings, or a hook over `setInterval` — nothing draws. It lives
 * in its own module because `lucidChat.tsx` has an Android twin, and a `.android.tsx` file cannot
 * import its own base name (Metro resolves the platform extension first, so `./lucidChat` from
 * inside `lucidChat.android.tsx` resolves back to itself and recurses until the stack blows). Both
 * files `export * from './lucidChatShared'`, so a caller sees the same names whichever one Metro
 * hands it, and there is exactly one `messagesToMarkdown` rather than two that drift.
 *
 * The line is drawn at "does it produce pixels": `fabGlass` builds SwiftUI modifiers and
 * `HeaderTitle` renders, so those stay in the platform files even though they look constant-ish.
 */

export const ACCENT = '#0A84FF';
export const MUTED = '#8E8E93';
// A session with an unseen finished reply. Re-exported from the theme rather than spelled out
// again here — the Activity bell wears the same yellow for the same reason, and two literals
// drift.
export const YELLOW = ATTENTION_YELLOW;

/** Glyph point size for the floating circles above the composer. */
export const FAB_ICON_SIZE = 24;
export const FAB_DIAMETER = 56;
/** A faint disc drawn *behind* the glass so transcript text stops bleeding through the translucent
 *  platter — the "blocked text" that reads as garble under a clear fab. `background` applied after
 *  `glassEffect` lands at the very back of the fab's layer stack, so each circle still reads as
 *  glass, just less see-through. Tune the alpha on device: lower = clearer glass, higher = less
 *  bleed-through. Unread on Android, where the fab is an opaque tonal circle and has nothing to
 *  see through. */
export const FAB_SCRIM = { light: '#FFFFFF80', dark: '#00000099' } as const;

/** The side inset the Code transcript keeps between its column and the edges of the surface. */
export const TRANSCRIPT_INSET = 16;

/**
 * How wide the Code transcript's column actually is, and the symmetric gutter that centres it.
 *
 * Measured off the SCENE, not the window. On a wide canvas the tab chrome is a rail down the
 * leading edge and `(tabs)/_layout` pads every scene container by `chrome.left`, so the window is
 * wider than anything laid out inside it. Centring on the window put the column off-centre by half
 * the rail and left it that much narrower than CODE_CONTENT_WIDTH.
 *
 * `content` is for a child that has to draw a real number instead of flexing: the Fleet pile is an
 * SVG silhouette, and on iOS it hangs inside an `RNHostView matchContents` whose width follows its
 * own content, so measuring the column is not available to it. `width - 32` was that number before
 * this, and it was the window's width — on an iPad it drew the cards several hundred points wider
 * than the column they sit in.
 */
export function useCodeColumn(): { gutter: number; content: number } {
  const { width } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const { left } = useChromeInsets();
  const scene = Math.max(0, width - left);
  const gutter = largeScreen ? Math.max(0, (scene - CODE_CONTENT_WIDTH) / 2) : 0;
  return { gutter, content: Math.max(0, scene - 2 * (TRANSCRIPT_INSET + gutter)) };
}

/** owner/name → name. The header (and the working accessory) show the short repo.
 *  (Param is `repoId`, not `id` — that name is taken by the scroll-target modifier on iOS.) */
export function shortRepo(repoId: string): string {
  const i = repoId.lastIndexOf('/');
  return i >= 0 ? repoId.slice(i + 1) : repoId;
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

/** One tool call, anchored to the `text` offset it fired at. */
export type ToolMark = { name: string; afterChars: number };
type Segment = { type: 'text'; text: string } | { type: 'tools'; names: string[] };

/** Interleave narration and tool calls in the order they actually happened. Only the Markdown
 *  export uses this now — it's the ground-truth record of the turn, so it keeps the ordering.
 *  The on-screen bubble deliberately doesn't: see `ToolLine`. */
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
  for (const msg of transcriptMessages(messages)) {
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

/** Which orb animation fits what Lucid is doing this instant. A read/search tool in flight reads as
 *  `searching`; an edit/write/run tool as `solving`; prose streaming with no tool as `shaping`; and
 *  the bare pre-token wait (or anything unrecognised) as `working`. Chat only uses these four of the
 *  orb's six states — `listening`/`composing` belong to the voice surface. */
export function orbStateForTurn(
  tools: ToolMark[] | undefined,
  hasText: boolean
): 'searching' | 'solving' | 'shaping' | 'working' {
  const last = tools && tools.length ? tools[tools.length - 1].name.toLowerCase() : '';
  if (last) {
    if (/read|grep|glob|search|fetch|list|explore|find|web|get|todo|ls/.test(last))
      return 'searching';
    if (
      /edit|write|patch|apply|bash|notebook|create|delete|move|run|update|command|multi/.test(last)
    )
      return 'solving';
    return 'working';
  }
  return hasText ? 'shaping' : 'working';
}

/** The label a reply's one tool line carries. Mid-turn only the tool in flight is worth naming;
 *  once the turn settles, only the tally is. */
export function toolLineLabel(tools: ToolMark[], working: boolean): string {
  const rest = tools.length - 1;
  return working
    ? `${tools[tools.length - 1].name}…`
    : rest === 0
      ? `${tools[0].name} used`
      : `${tools[0].name} and ${rest} more tool${rest === 1 ? '' : 's'} used`;
}

/** The prompt behind a lucid turn: the user message immediately before it, which is how
 *  `runTurn` appends the pair. Falls back to a placeholder rather than an empty row. */
export function promptFor(messages: AskMessage[], lucidId: string): string {
  const at = messages.findIndex((m) => m.id === lucidId);
  const prev = at > 0 ? messages[at - 1] : undefined;
  return prev?.role === 'user' && prev.text.trim() ? prev.text.trim() : 'Photo';
}

/** Live controls accept text only; attachments must remain in the normal turn queue. */
export function canSteerQueued(messages: AskMessage[], lucidId: string): boolean {
  const at = messages.findIndex((message) => message.id === lucidId && message.state === 'queued');
  const user = at > 0 ? messages[at - 1] : undefined;
  return user?.role === 'user' && !!user.text.trim() && !user.images?.length;
}

/** One control at a time: editing, deleting and steering must not race each other. */
export function useQueuedActions(actions: {
  edit?: (id: string) => Promise<void>;
  remove?: (id: string) => Promise<void>;
  send?: (id: string) => Promise<void>;
}) {
  type Action = keyof typeof actions;
  const [pending, setPending] = React.useState<{ id: string; action: Action } | null>(null);
  const pendingRef = React.useRef(false);
  const run = async (action: Action, id: string) => {
    const perform = actions[action];
    if (!perform || pendingRef.current) return;
    pendingRef.current = true;
    setPending({ id, action });
    try {
      await perform(id);
    } catch (error) {
      Alert.alert(
        action === 'send'
          ? 'Could not send to the current turn'
          : action === 'edit'
            ? 'Could not edit queued message'
            : 'Could not delete queued message',
        error instanceof Error ? error.message : 'The message is still queued.'
      );
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  };
  return { pending, run };
}

/** The status line for a turn that ended abnormally. Shared because the wording is the contract
 *  with the user, not a rendering choice — an Android copy would drift the moment either side is
 *  edited. `interrupted` has no line of its own: it is still recovering, so both platforms draw a
 *  spinner and the "Reconnecting…" string beside it. */
export function turnStatusText(
  state: AskMessage['state'],
  note: string | undefined,
  hasBody: boolean
): string {
  return state === 'error'
    ? note || 'Lucid ran into an error.'
    : hasBody
      ? 'This reply was cut off before Lucid finished.'
      : note || 'Lucid didn’t respond — is the daemon running on your computer?';
}
