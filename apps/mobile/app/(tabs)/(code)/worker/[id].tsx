import * as React from 'react';
import { Alert, Linking, Pressable, Text, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatBeam } from '@/components/native/ChatBeam';
import { ChatGlow } from '@/components/native/ChatGlow';
import {
  ConnectionToast,
  connStateOf,
  useStableConnState,
} from '@/components/native/ConnectionToast';
import { ChatSurface, HeaderTitle } from '@/components/native/lucidChat';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { BAR_RESERVED } from '@/components/tabbar/constants';
import { useFleetState } from '@/hooks/useFleetContext';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useEnvStore } from '@/stores/envStore';
import { useRegisterChatStop } from '@/stores/chatStopStore';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';

/**
 * A single worker's own chat — its brief as the opening bubble, then a streaming reply per run.
 * Reached by tapping a card on the Fleet board (`(code)/index`), which `router.push`es here. It's a
 * real pushed stack screen now (not the old in-screen `setSelectedWorker` toggle), so the native
 * back button and the iOS edge-swipe-to-pop come for free — the whole reason it was promoted.
 *
 * Fleet state lives in `FleetProvider` (mounted in `(code)/_layout`) so this screen and the board
 * read the same lanes. Sends steer the worker in its own worktree; nothing here needs the Lead's
 * routing because you're already in the worker's room.
 */
export default function WorkerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const workerId = id ?? '';
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const voiceMode = useEnvStore((s) => s.voiceMode);

  const { activeRepo, setViewing, status, daemonConnected, closeCode, yielded, machine, reconnect } =
    useLucid();
  const fleet = useFleetState();

  const workerLane = fleet.state.workers[workerId];
  // "Worker 1", "Worker 2"… in spawn order, scoped to this worker's repo so the number matches the
  // board card (the board only shows one repo's lanes). Record keys keep insertion order for uuidv7.
  const workerIndex =
    Object.values(fleet.state.workers)
      .filter((w) => w.repoId === workerLane?.repoId)
      .findIndex((w) => w.workerId === workerId) + 1;
  const messages = workerLane?.messages ?? EMPTY_MESSAGES;
  const sending = !!workerLane?.sending;
  const composerRef = React.useRef<LucidComposerHandle>(null);
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode, yielded));

  // A worker that has work on its branch but no PR can be delivered by hand — the case a spawn's
  // own delivery never covers because the run died and you steered it home instead. `prUrl` alone
  // gates "already delivered", so a run that ended `merged` with a FAILED PR still offers Deliver
  // as a retry; a worker that only ever answered a question has no branch and offers nothing.
  const canDeliver =
    !!workerLane &&
    !workerLane.prUrl &&
    workerLane.status !== 'queued' &&
    workerLane.status !== 'working' &&
    !!(workerLane.diff || workerLane.diffStat || workerLane.branch);

  // The worker vanished (fleet reset, or it was removed under us) — there's nothing to steer, so
  // fall back to the board rather than stranding on a missing lane.
  React.useEffect(() => {
    if (!workerLane && router.canGoBack()) router.back();
  }, [workerLane, router]);

  // Keep the repo marked "viewing" while its worker is open (clears the repo's attention dot), the
  // way the board does — the board blurs when we push here, so this screen owns it now.
  useFocusEffect(
    React.useCallback(() => {
      setViewing(activeRepo);
      return () => setViewing(null);
    }, [setViewing, activeRepo])
  );

  const submit = React.useCallback(
    (prompt: string) => {
      if (activeRepo) fleet.sendToWorker(activeRepo, workerId, prompt);
    },
    [activeRepo, workerId, fleet]
  );

  // Voice parity with the board: talk → the worker's reply is spoken; type → silent. Gated on focus
  // so the board's mic (still mounted underneath) and this one never both own capture.
  const [focused, setFocused] = React.useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );
  // Same deal as the board: while this worker streams and this screen is focused, the tab bar's
  // capsule becomes its stop button.
  useRegisterChatStop(sending && focused, () => fleet.stopWorker(workerId));
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });
  const voiceInput = useVoiceInput({
    enabled: voiceMode && activeRepo != null && focused,
    onFinal: (t) => {
      speakNextRef.current = true; // this turn was spoken → speak its reply
      submit(t);
    },
    onRecordingStart: () => {
      speak.stop(); // barge-in: silence an auto-spoken reply…
      void stopAloud(); // …and a manual long-press "Speak" too
    },
  });
  React.useEffect(() => {
    if (voiceInput.error) Alert.alert('Voice', voiceInput.error);
  }, [voiceInput.error]);

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <HeaderTitle
              title={workerLane ? `Worker ${workerIndex}` : 'Worker'}
              subtitle={workerLane?.status}
              scheme={scheme}
              compact
            />
          ),
          // Native back button + edge-swipe-to-pop, provided by the stack. Transparent bar the
          // transcript scrolls under; the SwiftUI scroll view fades its own content out beneath
          // it (iOS 26's scroll-edge effect), same as the board.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          headerRight: () =>
            workerLane?.prUrl ? (
              <Pressable
                onPress={() => Linking.openURL(workerLane.prUrl!)}
                hitSlop={10}
                style={{ paddingHorizontal: 8 }}>
                <Text style={{ color: '#0a84ff', fontSize: 15, fontWeight: '600' }}>PR ↗</Text>
              </Pressable>
            ) : canDeliver ? (
              <Pressable
                onPress={() => activeRepo && fleet.deliver(activeRepo, workerId)}
                disabled={workerLane?.delivering}
                hitSlop={10}
                style={{ paddingHorizontal: 8 }}>
                <Text
                  style={{
                    color: workerLane?.delivering ? '#8e8e93' : '#0a84ff',
                    fontSize: 15,
                    fontWeight: '600',
                  }}>
                  {workerLane?.delivering ? 'Delivering…' : 'Deliver'}
                </Text>
              </Pressable>
            ) : null,
        }}
      />
      {/* Ambient Aurora glow behind the transcript while the worker is thinking, plus the
          traveling beam along the bottom edge. */}
      <ChatGlow thinking={sending} scheme={scheme} />
      <ChatBeam thinking={sending} scheme={scheme} />
      <View style={{ flex: 1 }}>
        <ChatSurface
          composerRole="code"
          messages={messages}
          emptyHint=""
          placeholder="Steer this worker…"
          onSubmit={submit}
          onStop={() => fleet.stopWorker(workerId)}
          sending={sending}
          composerRef={composerRef}
          scheme={scheme}
          dark={dark}
          topInset={headerHeight}
          bottomInset={BAR_RESERVED}
          voice={
            voiceMode && activeRepo && focused
              ? {
                  active: true,
                  open: voiceInput.open,
                  recording: voiceInput.recording,
                  stopping: voiceInput.stopping,
                  tierLabel: voiceInput.tier,
                  onOpen: voiceInput.openSession,
                  onToggle: voiceInput.toggle,
                  onClose: voiceInput.closeSession,
                }
              : undefined
          }
        />
      </View>
      <ConnectionToast
        state={connState}
        machine={machine}
        topInset={headerHeight}
        onReconnect={reconnect}
        colorScheme={scheme}
      />
    </View>
  );
}
