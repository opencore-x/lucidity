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
} from '@expo/ui/swift-ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ACCENT, MUTED, shortRepo, streamingTurnOf, useThinkingWord } from '@/components/native/lucidChat';
import { useLucid, type AskMessage } from '@/hooks/useLucidAsk';

const STOP_RED = '#FF3B30';

/** A working session: its transcript key, the in-flight turn, and the turn's start time
 *  (parsed from the `l-<ts>` message id) so we can order by recency without `Date.now()`. */
type Working = { session: string; turn: AskMessage };

const startedAt = (turn: AskMessage): number => Number(turn.id.replace(/^l-/, '')) || 0;
const labelOf = (session: string): string => (session === '' ? 'Lucid' : shortRepo(session));
/** The current activity for a turn: its last tool name, or undefined before any tool runs
 *  (the caller falls back to a cycling thinking word). Tools carry only a name, not the
 *  target file — see the plan's follow-up note. */
const activityOf = (turn: AskMessage): string | undefined => turn.tools?.at(-1)?.name;

/** The capsule's leading "working" indicator: a small native circular spinner. Coding turns
 *  are open-ended (no percentage to report), so it stays indeterminate (no `value`). */
function WorkingSpinner() {
  return <ProgressView modifiers={[progressViewStyle('circular'), controlSize('small'), tint(ACCENT)]} />;
}

/**
 * Content for the iOS 26 tab-bar bottom accessory — the "Lucid is working" capsule. Mounted
 * only while at least one session streams (the parent gates on that), it reads {@link useLucid}
 * and renders one of three shapes:
 *
 *  - **focused** — you're viewing a session that's streaming: the capsule is that session
 *    (label + current activity + stop), with a `+N` menu if others also run.
 *  - **swarm, single** — one session streams and you're elsewhere: the rich capsule for it,
 *    tap to jump.
 *  - **swarm, multiple** — several stream and you're elsewhere: an aggregate "N sessions
 *    working" menu; pick one to jump.
 *
 * The system container supplies the Liquid Glass, so content stays minimal.
 */
export function LucidAccessory() {
  const placement = NativeTabs.BottomAccessory.usePlacement();
  const inline = placement === 'inline';
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const router = useRouter();
  const { sessions, viewing, stop, openRepo } = useLucid();
  const word = useThinkingWord(true); // cycles while mounted (only mounted while working)

  const working = React.useMemo<Working[]>(
    () =>
      Object.entries(sessions)
        .map(([session, msgs]) => {
          const turn = streamingTurnOf(msgs);
          return turn ? { session, turn } : null;
        })
        .filter((w): w is Working => w != null)
        .sort((a, b) => startedAt(b.turn) - startedAt(a.turn)),
    [sessions],
  );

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

  const count = working.length;
  if (count === 0) return null; // parent unmounts us; guard the transition frame

  const focused = viewing != null ? working.find((w) => w.session === viewing) : undefined;
  const primary = focused ?? working[0]!;
  const aggregate = !focused && count >= 2;

  const title = aggregate ? `${count} sessions working` : `${activityOf(primary.turn) ?? word}…`;

  return (
    // Fill the accessory width (not `matchContents`, which hugs content) so the trailing
    // controls can pin to the right edge with the label as a flexible spacer.
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      {aggregate ? (
        // Swarm view: the whole capsule is a native menu of the running sessions.
        <Menu
          label={
            <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 14, vertical: 8 }), contentShape(shapes.capsule())]}>
              <WorkingSpinner />
              <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>{title}</UIText>
              <Image systemName="chevron.up" size={12} color={MUTED} />
            </HStack>
          }>
          <Section title="Working">
            {working.map((w) => (
              <Button
                key={w.session || 'lucid'}
                label={`${labelOf(w.session)} · ${activityOf(w.turn) ?? 'Thinking'}`}
                systemImage={w.session === '' ? 'sparkles' : 'terminal'}
                onPress={() => jump(w.session)}
              />
            ))}
          </Section>
        </Menu>
      ) : (
        // Single / focused view: icon + activity (+ label) + optional +N menu + stop.
        <HStack
          spacing={10}
          alignment="center"
          modifiers={[
            frame({ maxWidth: Infinity }), // fill width so the stop button pins right
            padding({ horizontal: 14, vertical: 8 }),
            contentShape(shapes.capsule()),
            // Body tap jumps to the session (a no-op re-focus when you're already viewing it).
            onTapGesture(() => jump(primary.session)),
          ]}>
          <WorkingSpinner />
          {inline ? (
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>{title}</UIText>
          ) : (
            <VStack alignment="leading" spacing={1} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
              <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 })]}>{title}</UIText>
              <UIText modifiers={[foregroundStyle(MUTED), font({ size: 11 })]}>{labelOf(primary.session)}</UIText>
            </VStack>
          )}
          {count > 1 ? (
            // Focused mode with others also running: a small menu to reach them.
            <Menu label={<UIText modifiers={[foregroundStyle(ACCENT), font({ size: 13 })]}>{`+${count - 1}`}</UIText>}>
              <Section title="Also working">
                {working
                  .filter((w) => w.session !== primary.session)
                  .map((w) => (
                    <Button
                      key={w.session || 'lucid'}
                      label={`${labelOf(w.session)} · ${activityOf(w.turn) ?? 'Thinking'}`}
                      systemImage={w.session === '' ? 'sparkles' : 'terminal'}
                      onPress={() => jump(w.session)}
                    />
                  ))}
              </Section>
            </Menu>
          ) : null}
          {/* Stop only in swarm mode — in focused mode the composer on that same screen
              already has a stop, so a second one here is redundant. */}
          {!focused ? (
            <Button onPress={() => stop(primary.session)} modifiers={[buttonStyle('plain')]}>
              <Image systemName="stop.circle.fill" size={22} color={STOP_RED} />
            </Button>
          ) : null}
        </HStack>
      )}
    </Host>
  );
}
