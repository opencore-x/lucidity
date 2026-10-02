import { stoppableTurn } from '@/lib/chat-transcript';
import * as React from 'react';
import { Alert, Platform, View } from 'react-native';
import type { WorkspaceMode } from '@lucidity/shared';
import { Stack, useFocusEffect, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image, Menu, Section, Button } from '@expo/ui/swift-ui';
import { ChatBeam } from '@/components/native/ChatBeam';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
import { useComputerStore } from '@/stores/computerStore';
import { RepoWheel } from '@/components/native/RepoWheel';
import {
  ConnectionToast,
  connStateOf,
  useStableConnState,
} from '@/components/native/ConnectionToast';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import {
  ChatSurface,
  CloneRepoSheet,
  HeaderNewTabButton,
  HeaderTitle,
  workspaceLabel,
  shareConversation,
  shortRepo,
  fabGlass,
  FAB_DIAMETER,
  FAB_SCRIM,
  ACCENT,
  FAB_ICON_SIZE,
  YELLOW,
  type Suggestion,
  type EmptyNote,
} from '@/components/native/lucidChat';
import {
  SessionActionsMenu,
  inPlaceSupportOf,
} from '@/components/native/SessionActionsMenu';
import { PrListSheet } from '@/components/native/PrIndicator';
import { useFleetAttentionStore } from '@/stores/fleetAttentionStore';
import { useRegisterChatStop } from '@/stores/chatStopStore';
import { useFleetState } from '@/hooks/useFleetContext';
import type { WorkerLane } from '@/hooks/useFleet';
import {
  useGitHubMarkUri,
  usePullRequestMarkUri,
} from '@/components/native/GitHubMark';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import type { ComposerImage } from '@/lib/imageAttachments';
import { layout } from '@/lib/layout';
import { restoreRejectedDraft } from '@/stores/computerDraftStore';
import { useChromeInsets } from '@/components/tabbar/chrome';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';

const NEW_REPO = '__new__';
// Stable empty roster so the board doesn't re-render on every fleet change when no repo is open.
const EMPTY_WORKERS: Record<string, WorkerLane> = {};

/** Leading dot for a session row — conveys state at a glance (native menus tint every item
 *  the same colour, so state is carried by the dot's shape): filled = the open session,
 *  filled-with-! = a background reply that finished and is ready for review, hollow = idle. */
function sessionDot(id: string, active: string, attention: string[]) {
  if (id === active) return 'circle.fill' as const; // you're here
  if (attention.includes(id)) return 'exclamationmark.circle.fill' as const; // ready for review
  return 'circle' as const; // open, nothing new
}

/**
 * The floating session control — a glass FAB that opens a native menu: the open sessions
 * (switch, each with a state dot) and New conversation. Everything you do *to* a session
 * lives one circle up, in <SessionActionsMenu>, so the common act of hopping between repos
 * isn't buried under the rare ones. The + is also mirrored in the header. Host-less on
 * purpose — it renders inside ChatSurface's Host so it rides the keyboard.
 */
function SessionMenu({
  repos,
  active,
  attention,
  hasAttention,
  scrim,
  onSwitch,
  onNew,
  workers,
  onWorker,
  onNewWorker,
  onRestore,
}: {
  repos: string[];
  active: string;
  attention: string[]; // sessions with an unseen finished reply (ready for review)
  hasAttention: boolean; // any background reply is waiting → tint the FAB icon yellow
  scrim: string; // faint disc behind the glass so text stops bleeding through (see FAB_SCRIM)
  onSwitch: (id: string) => void;
  onNew: () => void;
  workers: WorkerLane[];
  onWorker: (id: string) => void;
  onNewWorker: () => void;
  onRestore: (id: string) => void;
}) {
  return (
    <Menu
      label={
        <Image
          systemName="square.stack"
          size={FAB_ICON_SIZE}
          color={hasAttention ? YELLOW : ACCENT}
          modifiers={fabGlass(FAB_DIAMETER, scrim)}
        />
      }
    >
      {/* Short names to fit the menu width; a dot marks state. */}
      <Section title="Main checkouts">
        {repos.map((r) => (
          <Button
            key={r}
            label={shortRepo(r)}
            systemImage={sessionDot(r, active, attention)}
            onPress={() => onSwitch(r)}
          />
        ))}
      </Section>
      <Section title="Workers">
        {workers
          .filter((w) => !w.archived)
          .map((w) => (
            <Button
              key={w.workerId}
              label={w.title}
              systemImage="arrow.triangle.branch"
              onPress={() => onWorker(w.workerId)}
            />
          ))}
        <Button label="New worker" systemImage="plus" onPress={onNewWorker} />
      </Section>
      {workers.some((w) => w.archived) ? (
        <Section title="Archived">
          {workers
            .filter((w) => w.archived)
            .map((w) => (
              <Button
                key={w.workerId}
                label={`Restore ${w.title}`}
                systemImage="arrow.uturn.backward"
                onPress={() => onRestore(w.workerId)}
              />
            ))}
        </Section>
      ) : null}
      <Button label="Choose repository" systemImage="folder" onPress={onNew} />
    </Menu>
  );
}

export default function CodeScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const chrome = useChromeInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const computerId = useComputerStore((state) => state.presence?.computer?.id);
  const router = useRouter();

  const {
    sessions,
    checkoutContexts,
    status,
    closeCode,
    yielded,
    daemonConnected,
    sessionIds,
    providerOf,
    continueWith,
    machine,
    repos,
    prs,
    refreshPrs,
    modeFor,
    prepareMainCheckout,
    activeRepo,
    setActiveRepo,
    focusNonce,
    openRepos,
    openRepo,
    needsAttention,
    hydrated,
    setViewing,
    code,
    resend,
    reconnect,
    stop,
    dropQueued,
    steerQueued,
    closeSession,
    clearSession,
    cloneRepo,
    getSnapshot,
    getDiagLog,
    getLedger,
    sendIncident,
  } = useLucid();
  // Fleet state lifted here (from the ConductorPanel modal) so the worktree-mode composer can
  // spawn workers and the sheet drills into the same lanes. #121: fleet is worktree-only.
  const fleet = useFleetState();
  const messages =
    activeRepo != null && (!computerId || !checkoutContexts[activeRepo] || checkoutContexts[activeRepo].computerId === computerId)
      ? (sessions[activeRepo] ?? EMPTY_MESSAGES)
      : EMPTY_MESSAGES;
  const sending = !!stoppableTurn(messages);
  const connState = useStableConnState(
    connStateOf(status, daemonConnected, closeCode, yielded),
  );
  const [diagOpen, setDiagOpen] = React.useState(false);
  const composerRef = React.useRef<LucidComposerHandle>(null);

  // Fleet pull-back (#344): the tab-bar accessory can ask us to reopen the board from another tab.
  const fleetOpenRequested = useFleetAttentionStore((s) => s.openRequested);
  React.useEffect(() => {
    // The Fleet accessory navigates to this tab first — which pops any open worker screen back to
    // the board — so all that's left here is to clear the one-shot flag.
    if (fleetOpenRequested) useFleetAttentionStore.getState().consumeOpen();
  }, [fleetOpenRequested]);

  // The fleet holds every repo's lanes in one map; the board on screen is only this repo's. Filter
  // by repoId so one repo's workers never render on another's board (or count toward its badge).
  const boardWorkers = React.useMemo(() => {
    if (!activeRepo) return EMPTY_WORKERS;
    const scoped: Record<string, WorkerLane> = {};
    for (const [id, w] of Object.entries(fleet.state.workers)) {
      if (w.repoId === activeRepo) scoped[id] = w;
    }
    return scoped;
  }, [fleet.state.workers, activeRepo]);

  // Mirror "needs attention" counts into the store so the tab badge + tab-bar accessory pull-back
  // keep working now that the ConductorPanel effect that used to write them is gone.
  React.useEffect(() => {
    const lanes = Object.values(boardWorkers).filter((w) => !w.archived);
    useFleetAttentionStore.getState().set({
      review: lanes.filter((w) => w.status === 'review').length,
      blocked: lanes.filter(
        (w) => w.status === 'blocked' || w.status === 'failed',
      ).length,
      done: fleet.state.phase === 'done',
    });
  }, [boardWorkers, fleet.state.phase]);
  const [showWheel, setShowWheel] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [prSheetOpen, setPrSheetOpen] = React.useState(false);

  // The wheel lists repos only (no general "Lucid" spoke — that lives on its own tab).
  const wheelItems = React.useMemo(
    () => [
      ...repos.map((r) => ({ id: r.id, label: r.id })),
      { id: NEW_REPO, label: '＋ New repo…' },
    ],
    [repos],
  );
  const attentionList = React.useMemo(
    () => Array.from(needsAttention).filter((id) => id !== ''),
    [needsAttention],
  );
  // Empty-chat hints for a coding session, scoped to the open repo.
  const codeSuggestions = React.useMemo<Suggestion[]>(
    () =>
      activeRepo
        ? [
            {
              icon: 'doc.text.magnifyingglass',
              label: 'Explain the codebase',
              prompt: `Give me a high-level tour of ${activeRepo}: what it does and how it's structured.`,
            },
            {
              icon: 'ladybug',
              label: 'Find & fix a bug',
              prompt: `Find a bug in ${activeRepo} and fix it.`,
            },
            {
              icon: 'checkmark.seal',
              label: 'Add tests',
              prompt: `Add tests for the most important untested code in ${activeRepo}.`,
            },
            {
              icon: 'arrow.triangle.branch',
              label: 'Review changes',
              prompt: `Review the most recent changes in ${activeRepo} and flag anything risky.`,
            },
          ]
        : [],
    [activeRepo],
  );
  // Show the fan wheel when explicitly opened OR when no repo is open. Gated on `hydrated`
  // so a returning user's restored coding session doesn't flash the wheel.
  const wheelVisible = hydrated && (showWheel || activeRepo == null);

  // Any explicit "focus this repo's chat" (a wheel pick, or an accessory jump from another tab)
  // bumps `focusNonce` — close the wheel so the jump lands on the chat instead of leaving the
  // picker up over it. Opening the wheel doesn't call openRepo, so this never fights it. The
  // no-op fire on mount is harmless (the wheel is already closed).
  React.useEffect(() => {
    setShowWheel(false);
  }, [focusNonce]);

  const activeRow = React.useMemo(
    () => repos.find((r) => r.id === activeRepo),
    [repos, activeRepo],
  );
  const activeMode: WorkspaceMode = 'in-place';
  const inPlace = React.useMemo(() => inPlaceSupportOf(activeRow), [activeRow]);
  const activePrs = activeRepo ? prs[activeRepo] : undefined;
  // GitHub's artwork for the actions menu's Repository and PR rows, resolved once per appearance.
  const githubMarkUri = useGitHubMarkUri(scheme);
  const prMarkUri = usePullRequestMarkUri(scheme);
  // The PR whose head is this session's branch — the "this work" PR. When it exists the session
  // actions fab goes yellow, the way the old branch-PR chip showed its #number in yellow.
  const activeBranchPr = React.useMemo(
    () =>
      activePrs?.branch
        ? activePrs.prs.find((p) => p.headRefName === activePrs.branch)
        : undefined,
    [activePrs],
  );

  // Pull the repo's open PRs when the tab gains focus (or the active repo/mode changes while
  // focused), so the chip reflects the session you're looking at. Cheap and daemon-gated.
  useFocusEffect(
    React.useCallback(() => {
      if (activeRepo) refreshPrs(activeRepo, activeMode);
    }, [activeRepo, activeMode, refreshPrs]),
  );
  // And once a turn finishes — Lucid may have just opened a PR — refresh so the chip appears
  // without a manual re-focus. Fires only on the streaming → settled edge.
  const prevSending = React.useRef(sending);
  React.useEffect(() => {
    if (prevSending.current && !sending && activeRepo)
      refreshPrs(activeRepo, activeMode);
    prevSending.current = sending;
  }, [sending, activeRepo, activeMode, refreshPrs]);

  const [mainError, setMainError] = React.useState<string>();
  const [preparedMain, setPreparedMain] = React.useState<{ repoId: string; computerId?: string }>();
  const mainReady = !!activeRepo && modeFor(activeRepo) === 'in-place' &&
    preparedMain?.repoId === activeRepo && preparedMain.computerId === computerId;
  React.useEffect(() => {
    if (!activeRepo || !hydrated || (sending && modeFor(activeRepo) !== 'in-place') || inPlace !== 'allowed') return;
    let alive = true;
    void prepareMainCheckout(activeRepo).then(
      () => {
        if (alive) {
          setPreparedMain({ repoId: activeRepo, computerId });
          setMainError(undefined);
          void fleet.refreshWorkers();
        }
      },
      (error) => {
        if (alive) setMainError((error as Error).message);
      },
    );
    return () => {
      alive = false;
    };
  }, [activeRepo, computerId, hydrated, sending, inPlace, daemonConnected, status, modeFor, prepareMainCheckout, fleet.refreshWorkers]);
  const emptyNote: EmptyNote = {
    title: 'Main checkout',
    body:
      mainError ??
      (inPlace === 'denied'
        ? 'This computer allows work in isolated workers. Create one from the workspace menu.'
        : !mainReady && daemonConnected
          ? 'Loading your conversation from the computer…'
          : 'Continue work in your existing checkout, or create an independent worker from the workspace menu.'),
  };
  const openWorker = React.useCallback(
    (id: string) => {
      router.push({
        pathname: '/worker/[id]',
        params: { id },
      } as unknown as Href);
    },
    [router],
  );
  const newWorker = React.useCallback(async () => {
    if (!activeRepo) return;
    const id = await fleet.createWorker(activeRepo);
    if (id) openWorker(id);
  }, [activeRepo, fleet.createWorker, openWorker]);
  const submit = React.useCallback(
    (prompt: string, images?: ComposerImage[]) => {
      if (!activeRepo) return;
      if (!mainReady || inPlace === 'denied') {
        restoreRejectedDraft(`code:${activeRepo}`, { text: prompt, images });
        Alert.alert(
          'Main checkout',
          mainError ??
            'The main checkout is not ready. Use New worker or reconnect and retry.',
        );
        return;
      }
      code(activeRepo, prompt, activeRow?.branch, images);
    },
    [activeRepo, mainReady, inPlace, mainError, code, activeRow],
  );

  // Voice (#290/#291): mirror the Lucid tab — one mic in the composer, no mode toggle. Talk → the
  // coding reply is spoken (code fences are stripped to "(code)", so it reads the prose, not the
  // diff); type → silent. Barge-in: starting to talk silences any reply mid-sentence. Dictation
  // routes through `submit`, same as a typed turn. Only live with a repo open.
  // Only the focused screen owns the mic. When a worker screen is pushed on top, this board blurs
  // but stays mounted, so gate voice on focus — otherwise two live capture sessions fight over the
  // engine. (See the matching gate in worker/[id].)
  const [focused, setFocused] = React.useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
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

  // While focused with a repo open the user is viewing it — clears its attention dot;
  // re-runs when the open repo changes. null off-tab, and on the wheel only when it's the root
  // (no session behind it). Opened over a live session the wheel is just an overlay — one tap
  // from the transcript it covers — so viewing stays put: the tab-bar accessory shouldn't slide
  // up to narrate a chat the user never left, and that chat's own reply shouldn't raise an
  // attention dot for a screen they're still on.
  useFocusEffect(
    React.useCallback(() => {
      setViewing(activeRepo);
      return () => setViewing(null);
    }, [setViewing, activeRepo]),
  );

  // Hand this turn's interrupt to the tab bar, which wears it in place of the Lucid mark for as
  // long as the reply runs. Focus-gated: a worker screen pushed on top leaves this board mounted
  // and possibly still streaming, and only one screen can own the capsule.
  useRegisterChatStop(sending && focused, () => {
    if (activeRepo) stop(activeRepo);
  });

  return (
    <View
      style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}
    >
      <Stack.Screen
        options={{
          title: activeRepo ? shortRepo(activeRepo) : 'Code',
          // Two-line title. Under the short repo name sits the workspace this session runs in —
          // the branch Lucid commits onto (#121). That's worth more of the subtitle than the
          // owner half of the id, which this line used to spend itself on. It only *reports*:
          // a nav title view can't receive taps, so the switcher lives in the session menu.
          // No repo open → plain "Code", no subtitle.
          headerTitle: () => (
            <HeaderTitle
              title={activeRepo ? shortRepo(activeRepo) : 'Code'}
              subtitle={
                activeRepo
                  ? `Main checkout${activeRow?.branch ? ` · ${activeRow.branch}` : ''}`
                  : null
              }
              scheme={scheme}
            />
          ),
          headerShown: !wheelVisible,
          // Transparent bar the transcript scrolls under. The fade over the content passing
          // beneath it is drawn by the SwiftUI scroll view itself (iOS 26's scroll-edge effect):
          // it needs nothing from us and is unaffected by this bar's appearance, which is why the
          // hand-rolled progressive-blur strip this screen used to stack on top of it is gone.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          headerLeft: () => (
            <DiagDot
              onPress={() => setDiagOpen(true)}
              getSnapshot={getSnapshot}
            />
          ),
          // A simple + opens the repo picker (new session). Blur the SwiftUI composer first so
          // the wheel opens in full, not squeezed above the keyboard.
          headerRight: () => (
            <HeaderNewTabButton
              onPress={() => {
                composerRef.current?.dismissKeyboard();
                setShowWheel(true);
              }}
              scheme={scheme}
            />
          ),
        }}
      />
      {/* Ambient Aurora glow behind the coding transcript, while Lucid is thinking, plus a
          traveling beam skimming the bottom edge under the composer. Two layers on purpose:
          the wash reads as mood, the line reads as a pulse. */}
      <ChatGlow thinking={sending} scheme={scheme} />
      <ChatBeam thinking={sending} scheme={scheme} />
      {!wheelVisible ? (
        // No outer paddingTop: the surface fills to the top so its scroll extends UNDER the
        // transparent header; `topInset` clears the first row (see ChatSurface). The scroll view
        // fades its own content out as it passes beneath the bar.
        <View style={{ flex: 1 }}>
          <ChatSurface
            commandSessionId={activeRepo ? sessionIds[activeRepo] : undefined}
            commandContext={
              activeRepo ? { repoId: activeRepo, mode: activeMode } : undefined
            }
            draftKey={`code:${activeRepo ?? 'none'}`}
            supportsImages
            feature="code"
            provider={activeRepo ? providerOf(activeRepo) : undefined}
            onContinueWith={
              activeRepo ? (to) => continueWith(activeRepo, to) : undefined
            }
            composerRole="code"
            messages={messages}
            emptyHint={
              activeRepo
                ? `Ask Lucid to work on ${activeRepo} — tap one, or just ask:`
                : ''
            }
            emptyNote={emptyNote}
            placeholder={
              activeRepo ? 'Lucid works alongside you' : 'Pick a repo…'
            }
            onSubmit={submit}
            onSteerQueued={
              activeRepo ? (id) => steerQueued(activeRepo, id) : undefined
            }
            onStop={() => {
              if (activeRepo) stop(activeRepo);
            }}
            onResend={activeRepo ? (id) => resend(activeRepo, id) : undefined}
            onDropQueued={
              activeRepo ? (id) => dropQueued(activeRepo, id) : undefined
            }
            sending={sending}
            composerRef={composerRef}
            scheme={scheme}
            dark={dark}
            suggestions={codeSuggestions}
            topInset={headerHeight}
            // Just the bar's height above the home indicator — ChatSurface's full-height Host
            // already insets its content by the home-indicator safe area, so the full clearance
            // would double-count it and float the composer a gap above the bar.
            //
            // Only a SwiftUI Host does that. On Android `Host` is the fallback shim, which is a
            // plain `<View>` and knows nothing about the safe area, so the composer cleared 44pt
            // of a bar whose top edge is at `insets.bottom + 44` and drew straight over it. The
            // bar's own `paddingBottom` is the same expression (see LucidTabBar), so this is the
            // two of them agreeing rather than a nudge.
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
              activeRepo ? (
                // Stacked top→bottom by ChatSurface's fab column: the session switcher, then the
                // session's own controls nearest the thumb. GitHub used to be a third circle on
                // top; it's a section inside the actions menu now. The column stays visible and
                // rides the keyboard (and slides away on scroll), so nothing here fights the
                // composer or transcript.
                <>
                  <SessionMenu
                    workers={Object.values(boardWorkers)}
                    onWorker={openWorker}
                    onNewWorker={() => void newWorker()}
                    onRestore={(id) => void fleet.restoreWorker(id)}
                    repos={openRepos}
                    active={activeRepo}
                    attention={attentionList}
                    hasAttention={attentionList.length > 0}
                    scrim={FAB_SCRIM[scheme]}
                    onSwitch={setActiveRepo}
                    onNew={() => {
                      composerRef.current?.dismissKeyboard();
                      setShowWheel(true);
                    }}
                  />
                  <SessionActionsMenu
                    scrim={FAB_SCRIM[scheme]}
                    machine={machine}
                    githubBase={activeRow?.htmlUrl}
                    githubMarkUri={githubMarkUri}
                    prMarkUri={prMarkUri}
                    pr={{
                      number: activeBranchPr?.number,
                      onPress: () => setPrSheetOpen(true),
                    }}
                    onShare={() =>
                      void shareConversation(messages, shortRepo(activeRepo))
                    }
                    onClear={() => {
                      clearSession(activeRepo);
                      composerRef.current?.setText('', { focus: false });
                    }}
                    onClose={() => {
                      closeSession(activeRepo);
                    }}
                  />
                </>
              ) : null
            }
          />
        </View>
      ) : null}
      <ConnectionToast
        state={connState}
        machine={machine}
        topInset={headerHeight}
        onReconnect={reconnect}
        colorScheme={scheme}
      />
      <RoomDiagnostics
        focusRequestId={messages.findLast((message) => message.requestId)?.requestId}
        visible={diagOpen}
        onClose={() => setDiagOpen(false)}
        getSnapshot={getSnapshot}
        getDiagLog={getDiagLog}
        getLedger={getLedger}
        sendIncident={sendIncident}
        scheme={scheme}
        colors={colors}
      />
      {wheelVisible ? (
        <RepoWheel
          items={wheelItems}
          active={activeRepo ?? ''}
          busy={attentionList}
          dismissible={activeRepo != null}
          onPick={(id) => {
            setShowWheel(false);
            if (id === NEW_REPO) setCloneOpen(true);
            else openRepo(id); // stack a tab (don't replace) + focus it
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
      {/* The repo-wide PR list, opened by tapping the PR fab. A sibling of ChatSurface (outside its
          SwiftUI Host) so the RN modal presents correctly. */}
      <PrListSheet
        visible={prSheetOpen}
        onClose={() => setPrSheetOpen(false)}
        result={activePrs}
        dark={dark}
      />
    </View>
  );
}
