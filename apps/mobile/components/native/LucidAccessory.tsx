import * as React from 'react';
import { useRouter } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Host, HStack, VStack, Image, Button, Menu, Section, ProgressView, Text as UIText } from '@expo/ui/swift-ui';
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
} from '@expo/ui/swift-ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ACCENT, MUTED, shortRepo, streamingTurnOf, useThinkingWord } from '@/components/native/lucidChat';
import { useLucid, type AskMessage } from '@/hooks/useLucidAsk';

const STOP_RED = '#FF3B30';
const DONE_GREEN = '#34C759';

/** An item the accessory represents: a session that's mid-turn ('working', with its in-flight
 *  turn) or one that finished while you were elsewhere ('done', from `needsAttention`). */
type Item = { session: string; state: 'working'; turn: AskMessage } | { session: string; state: 'done' };
type SFSymbol = NonNullable<React.ComponentProps<typeof Image>['systemName']>;

const startedAt = (turn: AskMessage): number => Number(turn.id.replace(/^l-/, '')) || 0;
const labelOf = (session: string): string => (session === '' ? 'Lucid' : shortRepo(session));
/** The current activity for a turn: its last tool name, or undefined before any tool runs.
 *  Tools carry only a name, not the target file — see the plan's follow-up note. */
const activityOf = (turn: AskMessage): string | undefined => turn.tools?.at(-1)?.name;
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

/** Two-line style (regular placement): a status title + the session as a subtitle. */
function titleFor(it: Item, word: string): string {
  return it.state === 'working' ? `${activityOf(it.turn) ?? word}…` : 'Done';
}
/** One-line style (inline/menu): `session · activity` or `session · Done` on a single row. */
function lineFor(it: Item, word: string): string {
  return it.state === 'working' ? `${labelOf(it.session)} · ${activityOf(it.turn) ?? word}` : `${labelOf(it.session)} · Done`;
}

/**
 * Content for the iOS 26 tab-bar bottom accessory. Only mounted while OFF the chat screens
 * (the parent gates on `viewing === null`), so it never appears over a transcript. It reads
 * {@link useLucid} and surfaces two kinds of session as a status + tap-to-jump shortcut while
 * you browse the rest of the app:
 *
 *  - **working** — a session is mid-turn (spinner + current activity). Tap → jump; a single
 *    working item also gets a stop button.
 *  - **done** — a session finished while you were elsewhere (`needsAttention`); it lingers as a
 *    green-check shortcut until you open it. Tap → jump (which clears its attention flag).
 *
 * One item → a rich capsule; several → an aggregate menu. The system container supplies the
 * Liquid Glass, so content stays minimal (a single line + a trailing control).
 */
export function LucidAccessory() {
  const inline = NativeTabs.BottomAccessory.usePlacement() === 'inline';
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const router = useRouter();
  const { sessions, stop, openRepo, needsAttention } = useLucid();

  // Streaming sessions, most-recent turn first.
  const working = React.useMemo(
    () =>
      Object.entries(sessions)
        .map(([session, msgs]) => {
          const turn = streamingTurnOf(msgs);
          return turn ? ({ session, state: 'working', turn } as const) : null;
        })
        .filter((w): w is Extract<Item, { state: 'working' }> => w != null)
        .sort((a, b) => startedAt(b.turn) - startedAt(a.turn)),
    [sessions],
  );
  const word = useThinkingWord(working.length > 0); // cycles only while something is working

  // Finished-but-unseen sessions (excluding any that are streaming again).
  const done = React.useMemo(() => {
    const streaming = new Set(working.map((w) => w.session));
    return Array.from(needsAttention)
      .filter((s) => !streaming.has(s))
      .map((session) => ({ session, state: 'done' }) as const);
  }, [needsAttention, working]);

  const jump = React.useCallback(
    (session: string) => {
      if (session === '') router.navigate('/(tabs)/(ask)');
      else {
        openRepo(session); // ensure the repo is on the strip + focused before switching tabs
        router.navigate('/(tabs)/(code)');
      }
    },
    [router, openRepo],
  );

  const items: Item[] = [...working, ...done]; // live sessions first, then finished shortcuts
  const count = items.length;
  if (count === 0) return null; // parent unmounts us; guard the transition frame

  const primary = items[0]!;
  const anyWorking = working.length > 0;

  if (count >= 2) {
    // Aggregate: the whole capsule is a native menu of every working/finished session.
    const title = anyWorking ? `${working.length} working` : `${done.length} ready`;
    return (
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <Menu
          label={
            <HStack spacing={9} alignment="center" modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 14, vertical: 8 }), contentShape(shapes.capsule())]}>
              <Indicator working={anyWorking} />
              <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 }), lineLimit(1), frame({ maxWidth: Infinity, alignment: 'leading' })]}>{title}</UIText>
              <Image systemName="chevron.up" size={12} color={MUTED} />
            </HStack>
          }>
          <Section title="Sessions">
            {items.map((it) => (
              <Button key={it.session || 'lucid'} label={lineFor(it, 'Thinking')} systemImage={menuIconOf(it)} onPress={() => jump(it.session)} />
            ))}
          </Section>
        </Menu>
      </Host>
    );
  }

  // Single item — one line: [indicator] session · activity/Done  [stop while working].
  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <HStack
        spacing={9}
        alignment="center"
        modifiers={[
          frame({ maxWidth: Infinity }), // fill width so the stop button pins right
          padding({ horizontal: 14, vertical: 8 }),
          contentShape(shapes.capsule()),
          onTapGesture(() => jump(primary.session)),
        ]}>
        <Indicator working={primary.state === 'working'} />
        {inline ? (
          // Docked into the tab row — only room for one line.
          <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 }), lineLimit(1), frame({ maxWidth: Infinity, alignment: 'leading' })]}>{lineFor(primary, word)}</UIText>
        ) : (
          // Expanded — two lines: status over the session. lineLimit(1) each so neither wraps
          // (a wrapped line is what overflowed the accessory height before).
          <VStack alignment="leading" spacing={1} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 }), lineLimit(1)]}>{titleFor(primary, word)}</UIText>
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 11 }), lineLimit(1)]}>{labelOf(primary.session)}</UIText>
          </VStack>
        )}
        {primary.state === 'working' ? (
          <Button onPress={() => stop(primary.session)} modifiers={[buttonStyle('plain')]}>
            <Image systemName="stop.circle.fill" size={22} color={STOP_RED} />
          </Button>
        ) : null}
      </HStack>
    </Host>
  );
}
