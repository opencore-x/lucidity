import { isActiveTurn } from '@/lib/chat-transcript';
import * as React from 'react';
import { useRouter } from 'expo-router';
import {
  Host,
  HStack,
  Image,
  Button,
  Menu,
  Section,
  ProgressView,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  foregroundStyle,
  font,
  contentShape,
  shapes,
  onTapGesture,
  tint,
  controlSize,
  progressViewStyle,
  buttonStyle,
  lineLimit,
  accessibilityLabel,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import {
  ACCENT,
  MUTED,
  shortRepo,
  useThinkingWord,
} from '@/components/native/lucidChat';
import { useLucid, type AskMessage } from '@/hooks/useLucidAsk';
import { useFleetAttentionStore, fleetNewsSummary } from '@/stores/fleetAttentionStore';

const ATTENTION_RED = '#FF3B30';
const DONE_GREEN = '#34C759';

/** An item the accessory represents: a session that's mid-turn ('working', with its in-flight
 *  turn) or one that finished while you were elsewhere ('done', from `needsAttention`). */
type Item =
  | { session: string; state: 'working'; turn: AskMessage }
  | { session: string; state: 'done' };
type SFSymbol = NonNullable<React.ComponentProps<typeof Image>['systemName']>;

const startedAt = (turn: AskMessage): number => Number(turn.id.replace(/^l-/, '')) || 0;
const labelOf = (session: string): string => (session === '' ? 'Lucid' : shortRepo(session));
/** The current activity for a turn: its last tool name, or undefined before any tool runs.
 *  Tools carry only a name, not the target file — see the plan's follow-up note. */
const activityOf = (turn: AskMessage): string | undefined =>
  turn.state === 'interrupted' ? 'Reconnecting…' : turn.tools?.at(-1)?.name;
const menuIconOf = (it: Item): SFSymbol =>
  it.state === 'done' ? 'checkmark.circle' : it.session === '' ? 'sparkles' : 'terminal';

/** The capsule's leading indicator: a live spinner while working, a green check once done. */
function Indicator({ working }: { working: boolean }) {
  return working ? (
    <ProgressView modifiers={[progressViewStyle('circular'), controlSize('small'), tint(ACCENT)]} />
  ) : (
    <Image systemName="checkmark.circle.fill" size={16} color={DONE_GREEN} />
  );
}

/** One-line label so it always fits the short accessory height, in either placement. A two-line
 *  title/subtitle overflows and overlaps even with `lineLimit(1)` on each line — the height, not
 *  wrapping, is the constraint. `session · activity` while working, `session · Done` once finished. */
function lineFor(it: Item, word: string): string {
  return it.state === 'working'
    ? `${labelOf(it.session)} · ${activityOf(it.turn) ?? word}`
    : `${labelOf(it.session)} · Done`;
}

/**
 * Content for the iOS 26 tab-bar bottom accessory. Only mounted while OFF the chat screens
 * (the parent gates on `viewing === null`), so it never appears over a transcript. It reads
 * {@link useLucid} and surfaces two kinds of session as a status + tap-to-jump shortcut while
 * you browse the rest of the app:
 *
 *  - **working** — a session is mid-turn (spinner + current activity). Tap → jump.
 *  - **done** — a session finished while you were elsewhere (`needsAttention`); it lingers as a
 *    green-check shortcut until you open it. Tap → jump (which clears its attention flag).
 *
 * One item → a rich capsule; several → an aggregate menu. The system container supplies the
 * Liquid Glass, so content stays minimal (a single line + a trailing control).
 */
/** The general (no-repo) chat, mirroring CHAT_SESSION in useLucidAsk. */
const CHAT_SESSION = '';

export function LucidAccessory() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const router = useRouter();
  const { sessions, openRepo, needsAttention } = useLucid();
  const fleetReview = useFleetAttentionStore((s) => s.review);
  const fleetBlocked = useFleetAttentionStore((s) => s.blocked);
  const fleetDone = useFleetAttentionStore((s) => s.done);
  const fleetNews = fleetReview > 0 || fleetBlocked > 0 || fleetDone;

  // Streaming sessions, most-recent turn first. The general chat ('') is excluded throughout:
  // it has no screen to jump to any more (#326), and its replies come back spoken, so a
  // "go and read this" shortcut is answering a question nobody asked. Code sessions still need
  // it — those produce diffs you have to look at.
  const working = React.useMemo(
    () =>
      Object.entries(sessions)
        .filter(([session]) => session !== CHAT_SESSION)
        .map(([session, msgs]) => {
          const turn = msgs.findLast(isActiveTurn);
          return turn ? ({ session, state: 'working', turn } as const) : null;
        })
        .filter((w): w is Extract<Item, { state: 'working' }> => w != null)
        .sort((a, b) => startedAt(b.turn) - startedAt(a.turn)),
    [sessions]
  );
  const word = useThinkingWord(working.length > 0); // cycles only while something is working

  // Finished-but-unseen sessions (excluding any that are streaming again).
  const done = React.useMemo(() => {
    const streaming = new Set(working.map((w) => w.session));
    return Array.from(needsAttention)
      .filter((s) => s !== CHAT_SESSION && !streaming.has(s))
      .map((session) => ({ session, state: 'done' }) as const);
  }, [needsAttention, working]);

  const jump = React.useCallback(
    (session: string) => {
      // Only code sessions reach here — '' is filtered out above.
      openRepo(session); // ensure the repo is on the strip + focused before switching tabs
      router.navigate('/(tabs)/(code)');
    },
    [router, openRepo]
  );

  const items: Item[] = [...working, ...done]; // live sessions first, then finished shortcuts
  const count = items.length;
  if (count === 0) {
    // No Lucid session occupies the accessory — surface the fleet if it needs you (#344). Tap
    // jumps to Code and asks it to reopen the full-screen Fleet.
    if (fleetNews) {
      return (
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <HStack
            spacing={9}
            alignment="center"
            modifiers={[
              frame({ maxWidth: Infinity }),
              padding({ horizontal: 14, vertical: 8 }),
              contentShape(shapes.capsule()),
              onTapGesture(() => {
                router.navigate('/(tabs)/(code)');
                useFleetAttentionStore.getState().requestOpen();
              }),
            ]}>
            <Image
              systemName={fleetBlocked > 0 ? 'exclamationmark.triangle.fill' : 'person.2.fill'}
              size={16}
              color={fleetBlocked > 0 ? ATTENTION_RED : DONE_GREEN}
            />
            <UIText
              modifiers={[
                foregroundStyle(MUTED),
                font({ size: 14 }),
                lineLimit(1),
                frame({ maxWidth: Infinity, alignment: 'leading' }),
              ]}>
              {`Fleet · ${fleetNewsSummary({ review: fleetReview, blocked: fleetBlocked, done: fleetDone })}`}
            </UIText>
            <Image systemName="chevron.right" size={12} color={MUTED} />
          </HStack>
        </Host>
      );
    }
    return null; // parent unmounts us; guard the transition frame
  }

  const primary = items[0]!;
  const anyWorking = working.length > 0;

  if (count >= 2) {
    // Aggregate: the whole capsule is a native menu of every working/finished session.
    const title = anyWorking ? `${working.length} working` : `${done.length} ready`;
    return (
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <Menu
          label={
            <HStack
              spacing={9}
              alignment="center"
              modifiers={[
                frame({ maxWidth: Infinity }),
                padding({ horizontal: 14, vertical: 8 }),
                contentShape(shapes.capsule()),
              ]}>
              <Indicator working={anyWorking} />
              <UIText
                modifiers={[
                  foregroundStyle(MUTED),
                  font({ size: 14 }),
                  lineLimit(1),
                  frame({ maxWidth: Infinity, alignment: 'leading' }),
                ]}>
                {title}
              </UIText>
              <Image systemName="chevron.up" size={12} color={MUTED} />
            </HStack>
          }>
          <Section title="Sessions">
            {items.map((it) => (
              <Button
                key={it.session || 'lucid'}
                label={lineFor(it, 'Thinking')}
                systemImage={menuIconOf(it)}
                onPress={() => jump(it.session)}
              />
            ))}
          </Section>
        </Menu>
      </Host>
    );
  }

  // Single item — the entire capsule opens the task, including the trailing chevron.
  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <Button
        onPress={() => jump(primary.session)}
        modifiers={[
          buttonStyle('plain'),
          accessibilityLabel(`Open task: ${lineFor(primary, word)}`),
        ]}>
        <HStack
          spacing={9}
          alignment="center"
          modifiers={[
            frame({ maxWidth: Infinity }),
            padding({ horizontal: 14, vertical: 8 }),
            contentShape(shapes.capsule()),
          ]}>
          <Indicator working={primary.state === 'working'} />
          <UIText
            modifiers={[
              foregroundStyle(MUTED),
              font({ size: 14 }),
              lineLimit(1),
              frame({ maxWidth: Infinity, alignment: 'leading' }),
            ]}>
            {lineFor(primary, word)}
          </UIText>
          <Image systemName="chevron.right" size={14} color={ACCENT} />
        </HStack>
      </Button>
    </Host>
  );
}
