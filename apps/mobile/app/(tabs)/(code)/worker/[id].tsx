import { sessionProvider } from '@lucidity/shared';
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
import {
  ChatSurface,
  FAB_SCRIM,
  HeaderTitle,
  shareConversation,
  promptFor,
} from '@/components/native/lucidChat';
import { SessionActionsMenu } from '@/components/native/SessionActionsMenu';
import { useGitHubMarkUri, usePullRequestMarkUri } from '@/components/native/GitHubMark';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import { useChromeInsets } from '@/components/tabbar/chrome';
import { queuedWorkerMessages } from '@/lib/fleetHeal';
import { useFleetState } from '@/hooks/useFleetContext';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useEnvStore } from '@/stores/envStore';
import { useRegisterChatStop } from '@/stores/chatStopStore';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';

/** The number out of a GitHub PR URL, so the fab's PR row can name it the way the session's does. */
function prNumberOf(url: string): number | undefined {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? Number(m[1]) : undefined;
}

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
  const colors = useThemeColors();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();
  const chrome = useChromeInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const voiceMode = useEnvStore((s) => s.voiceMode);

  const {
    activeRepo,
    setViewing,
    status,
    daemonConnected,
    closeCode,
    yielded,
    machine,
    reconnect,
    repos,
    getSnapshot,
    getDiagLog,
    getLedger,
    sendIncident,
  } = useLucid();
  const fleet = useFleetState();

  const workerLane = fleet.state.workers[workerId];
  // "Worker 1", "Worker 2"… in spawn order, scoped to this worker's repo so the number matches the
  // board card (the board only shows one repo's lanes). Record keys keep insertion order for uuidv7.
  const workerIndex =
    Object.values(fleet.state.workers)
      .filter((w) => w.repoId === workerLane?.repoId)
      .findIndex((w) => w.workerId === workerId) + 1;
  const pending = fleet.queued[workerId];
  const messages = React.useMemo(
    () => [...(workerLane?.messages ?? EMPTY_MESSAGES), ...queuedWorkerMessages(pending)],
    [workerLane?.messages, pending]
  );
  const sending = !!workerLane?.sending || workerLane?.status === 'working';
  const composerRef = React.useRef<LucidComposerHandle>(null);
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode, yielded));
  const [diagOpen, setDiagOpen] = React.useState(false);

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

  // The same actions fab the solo chat carries, with what a worker actually has: no workspace to
  // pick (a worker IS a worktree), nothing to clear (its transcript is its run), and Close takes it
  // off the board. Without this there was no way to close a worker at all — a misrouted or finished
  // one sat on the pile forever.
  const githubMarkUri = useGitHubMarkUri(scheme);
  const prMarkUri = usePullRequestMarkUri(scheme);
  const githubBase = repos.find((r) => r.id === activeRepo)?.htmlUrl;
  const prUrl = workerLane?.prUrl;

  const closeWorker = React.useCallback(() => {
    // Removing the lane pops this screen (the effect above), so nothing needs to navigate here.
    const remove = () => fleet.removeWorker(workerId);
    // Cheap when there's nothing to lose: a worker that only answered a question, or one whose PR
    // is already open, is just clutter. Confirm only when closing would actually throw work away —
    // a live run gets stopped mid-flight, and un-delivered commits are left on a branch nothing in
    // the app can reach again.
    const risky =
      sending || (!prUrl && !!(workerLane?.diff || workerLane?.diffStat || workerLane?.branch));
    if (!risky) return remove();
    Alert.alert(
      `Close Worker ${workerIndex}?`,
      sending
        ? 'It’s still working. Closing stops the run and takes it off the board.'
        : 'It has changes that haven’t been delivered. Closing leaves them on its branch with no way back to them from here.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Close', style: 'destructive', onPress: remove },
      ]
    );
  }, [
    fleet,
    workerId,
    workerIndex,
    sending,
    prUrl,
    workerLane?.diff,
    workerLane?.diffStat,
    workerLane?.branch,
  ]);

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
          // The board keeps its dot on the LEFT; here that slot is the stack's back button, so the
          // dot rides on the right. A worker steer is a plain `code` turn on the same socket, so
          // it lands in the same ledger the panel reads — the diagnosis works from either screen.
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {workerLane?.prUrl ? (
                <Pressable
                  onPress={() => Linking.openURL(workerLane.prUrl!)}
                  hitSlop={10}
                  style={{ paddingHorizontal: 8 }}>
                  <Text style={{ color: '#0a84ff', fontSize: 15, fontWeight: '600' }}>PR ↗</Text>
                </Pressable>
              ) : null}
              <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />
            </View>
          ),
        }}
      />
      {/* Ambient Aurora glow behind the transcript while the worker is thinking, plus the
          traveling beam along the bottom edge. */}
      <ChatGlow thinking={sending} scheme={scheme} />
      <ChatBeam thinking={sending} scheme={scheme} />
      <View style={{ flex: 1 }}>
        <ChatSurface
          draftKey={`worker:${id}`}
          supportsImages={false}
          provider={sessionProvider(workerLane?.resume)}
          composerRole="code"
          messages={messages}
          emptyHint=""
          placeholder="Steer this worker…"
          onSubmit={submit}
          onSteerQueued={(id) => fleet.steerQueued(workerId, id)}
          onDropQueued={(id) => fleet.dropQueued(workerId, id)}
          onResend={(id) => {
            if (activeRepo) fleet.sendToWorker(activeRepo, workerId, promptFor(messages, id), id);
          }}
          onStop={() => fleet.stopWorker(workerId)}
          sending={sending}
          composerRef={composerRef}
          scheme={scheme}
          dark={dark}
          topInset={headerHeight}
          bottomInset={chrome.bottom}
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
          fab={
            workerLane ? (
              <SessionActionsMenu
                scrim={FAB_SCRIM[scheme]}
                machine={machine}
                githubBase={githubBase}
                githubMarkUri={githubMarkUri}
                prMarkUri={prMarkUri}
                pr={
                  prUrl
                    ? {
                        number: prNumberOf(prUrl),
                        onPress: () => void Linking.openURL(prUrl),
                      }
                    : undefined
                }
                onShare={() => void shareConversation(messages, `worker-${workerIndex}`)}
                onClose={closeWorker}
                closeLabel="Close worker"
              />
            ) : null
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
      <RoomDiagnostics
        visible={diagOpen}
        onClose={() => setDiagOpen(false)}
        getSnapshot={getSnapshot}
        getDiagLog={getDiagLog}
        getLedger={getLedger}
        sendIncident={sendIncident}
        scheme={scheme}
        colors={colors}
      />
    </View>
  );
}
