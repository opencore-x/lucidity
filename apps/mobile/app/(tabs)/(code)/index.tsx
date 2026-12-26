import { useViewedLanConversation } from '@/lib/pairedLanViewing';
import { historyKey, useOlderHistory } from '@/lib/historyPages';
import { worktreeActivity } from '@/lib/worktree-sync';
import { desktopWorkspaceRepos, worktreeDisplayName, type WorkspaceMenuProps } from '@/lib/worktree-menu';
import { apiClient } from '@/api/client';
import { CodeTaskLinkContext, createCodeTaskLinks, taskIdentifierResolver } from '@/lib/codeTaskLinks';
import { CodeReferenceContext } from '@/lib/codeReferences';
import { useAuth } from '@clerk/clerk-expo';
import { usePendingCodingActivityStore } from '@/stores/pendingCodingActivityStore';
import { activityLinkMatches } from '@/lib/codingActivity/link';
import { viewCodingConversation } from '@/lib/codingProgressNotification';
import { stoppableTurn } from '@/lib/chat-transcript';
import * as React from 'react';
import { Alert, Keyboard, Platform, View } from 'react-native';
import { githubRepository, sessionProvider, type WorkspaceMode } from '@lucidity/shared';
import { Stack, useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StandaloneWorkspaceMenu, WorkspaceMenu } from '@/components/native/WorkspaceMenu';
import { pendingSwitch } from '@/lib/providerHandoff';
import { ChatBeam } from '@/components/native/ChatBeam';
import { ChatGlow } from '@/components/native/ChatGlow';
import { ChatSwitchTransition } from '@/components/code/ChatSwitchTransition';
import { ConversationOverviewSheet } from '@/components/code/ConversationOverviewSheet';
import { getOverviewHeaderOptions } from '@/components/code/overviewHeader';
import { useConversationOverview } from '@/hooks/useConversationOverview';
import { useEnvStore } from '@/stores/envStore';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { RepoWheel } from '@/components/native/RepoWheel';
import {
  StatusBanner,
  connStateOf,
  useStableConnState,
} from '@/components/native/StatusBanner';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import {
  ChatSurface,
  CloneRepoSheet,
  HeaderTitle,
  shareConversation,
  promptFor,
  shortRepo,
  type EmptyNote,
} from '@/components/native/lucidChat';
import {
  SessionActionsMenu,
  inPlaceSupportOf,
} from '@/components/native/SessionActionsMenu';
import { PrListSheet } from '@/components/native/PrIndicator';
import { useRegisterChatStop } from '@/stores/chatStopStore';
import { useWorktreesState } from '@/hooks/useWorktreesContext';
import type { WorkerLane } from '@/hooks/useWorktrees';
import {
  useGitHubMarkUri,
  usePullRequestMarkUri,
} from '@/components/native/GitHubMark';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import type { ComposerImage } from '@/lib/imageAttachments';
import { layout } from '@/lib/layout';
import { keepCodeDictation, useComputerDraftStore } from '@/stores/computerDraftStore';
import { useChromeInsets } from '@/components/tabbar/chrome';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useShellCommands } from '@/hooks/useShellCommands';
import { useCodeMessageReply } from '@/hooks/useCodeMessageReply';
import type { CodeReplyDraft } from '@/lib/codeMessageReply';
import { shellDraftCommand } from '@/lib/shellCommands';
import { submitCodeDictation } from '@/lib/codeVoiceSubmit';

const NEW_REPO = '__new__';
// Stable empty roster so the board doesn't re-render whenever a worktree changes while no repo is open.
const EMPTY_WORKERS: Record<string, WorkerLane> = {};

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
  const computerAccount = useComputerStore((state) => state.account);
  const router = useRouter();
  const { userId: activityAccount, isSignedIn } = useAuth();
  const activityTarget = usePendingCodingActivityStore(s => s.target);
  const params = useLocalSearchParams<{ worker?: string; repo?: string; computer?: string }>();

  const {
    sessions,
    checkoutContexts,
    mainPages,
    historyRefresh: mainHistoryRefresh,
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
    openRepos,
    closedDesktopRepos,
    focusNonce,
    openRepo,
    needsAttention,
    hydrated,
    setViewing,
    code,
    resend,
    reconnect,
    stop,
    dropQueued,
    steer,
    steerQueued,
    resumeQueued,
    closeSession,
    clearSession,
    cloneRepo,
    getSnapshot,
    getCodeConnection,
    getDiagLog,
    getLedger,
    sendIncident,
  } = useLucid();
  const worktrees = useWorktreesState();
  const { refreshWorkers } = worktrees;
  useFocusEffect(React.useCallback(() => { void refreshWorkers(); }, [refreshWorkers]));
  const [activityLookup, setActivityLookup] = React.useState<typeof activityTarget>(null);
  React.useEffect(() => {
    if (!activityTarget || !worktrees.hydrated || status !== 'open' || !daemonConnected) return;
    let cancelled = false;
    void refreshWorkers().then(() => { if (!cancelled) setActivityLookup(activityTarget); });
    const timeout = setTimeout(() => {
      if (usePendingCodingActivityStore.getState().target !== activityTarget) return;
      usePendingCodingActivityStore.getState().setTarget(null);
      Alert.alert('Session unavailable', 'This session could not be found on your connected computer.');
    }, 15_000);
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [activityTarget, worktrees.hydrated, status, daemonConnected, refreshWorkers]);
  React.useEffect(() => {
    if (!activityTarget || !activityAccount || !worktrees.hydrated || status !== 'open' || !computerId) return;
    if (!activityLinkMatches(activityTarget, activityAccount, computerId)) {
      usePendingCodingActivityStore.getState().setTarget(null);
      Alert.alert('Session unavailable', 'This activity belongs to another account or computer.');
      return;
    }
    const target = activityTarget.worker === 'main' ? null : worktrees.state.workers[activityTarget.worker];
    if (activityTarget.worker !== 'main' && !target) {
      if (activityLookup !== activityTarget) return;
      usePendingCodingActivityStore.getState().setTarget(null);
      Alert.alert('Session unavailable', 'This worktree could not be found. Refresh your worktrees and try again.');
      return;
    }
    if (activityTarget.worker === 'main' && !repos.some(r => r.id === activityTarget.repo)) return;
    if (target && (target.archived || target.repoId !== activityTarget.repo || target.computerId !== computerId)) {
      usePendingCodingActivityStore.getState().setTarget(null);
      Alert.alert('Session unavailable', 'This worktree is no longer available on your computer.');
      return;
    }
    openRepo(activityTarget.repo);
    worktrees.selectWorktree(activityTarget.repo, target?.workerId ?? null);
    usePendingCodingActivityStore.getState().setTarget(null);
  }, [activityTarget, activityLookup, activityAccount, computerId, status, repos, worktrees.hydrated, worktrees.state.workers, worktrees.selectWorktree, openRepo]);
  const workerId = activeRepo ? worktrees.selectedWorker(activeRepo) : null;
  const worker = workerId ? worktrees.state.workers[workerId] : undefined;
  const commandAvailability = useComputerAvailability('commands', sessionProvider(worker?.resume));
  const draftKey = workerId ? `worker:${workerId}` : `code:${activeRepo ?? 'none'}`;
  const messages = worker ? worker.messages :
    activeRepo != null && (!computerId || !checkoutContexts[activeRepo] || checkoutContexts[activeRepo].computerId === computerId)
      ? (sessions[activeRepo] ?? EMPTY_MESSAGES) : EMPTY_MESSAGES;
  const sending = !!stoppableTurn(messages) || !!worker?.sending;
  const lifecycleActivity = worktreeActivity(worker?.lifecycle);
  const archiving = (!!workerId && worktrees.archivingWorkers.has(workerId)) || worker?.lifecycle?.state === 'running';
  const preparing = !worker?.archived && (worker?.setupState === 'creating' || worker?.setup === 'running');
  const workerClearDisabled = !worker?.resume || !commandAvailability.canSend || !!worker?.sending ||
    messages.some((message) => ['sending', 'queued', 'streaming', 'interrupted'].includes(message.state ?? ''));
  const [refreshedLink, setRefreshedLink] = React.useState<string>();
  React.useEffect(() => {
    if (!params.worker || !worktrees.hydrated || !computerId) return;
    let alive = true;
    void refreshWorkers().finally(() => { if (alive) setRefreshedLink(params.worker); });
    return () => { alive = false; };
  }, [params.worker, worktrees.hydrated, computerId, refreshWorkers]);
  React.useEffect(() => {
    if (!worktrees.hydrated) return;
    if (params.computer && !computerId) return;
    if (params.computer && params.computer !== computerId) {
      Alert.alert('Different computer', 'This notice belongs to another connected computer. Its conversation has not been opened.');
      router.setParams({ worker: undefined, repo: undefined, computer: undefined });
      return;
    }
    if (params.repo && !params.worker) {
      openRepo(params.repo);
      worktrees.selectWorktree(params.repo, null);
      router.setParams({ repo: undefined, computer: undefined });
      return;
    }
    if (!params.worker) return;
    const target = worktrees.state.workers[params.worker];
    // A restored worktree may arrive in the focus refresh after this link is opened.
    if (!target && refreshedLink !== params.worker) return;
    if (!target || target.archived || (params.repo && target.repoId !== params.repo)) {
      Alert.alert('Conversation unavailable', 'This worktree could not be opened. Reconnect to its computer or find it in your archived worktrees.');
      router.setParams({ worker: undefined, repo: undefined, computer: undefined });
      return;
    }
    openRepo(target.repoId);
    worktrees.selectWorktree(target.repoId, target.workerId);
    router.setParams({ worker: undefined, repo: undefined, computer: undefined });
  }, [params.worker, params.repo, params.computer, computerId, refreshedLink, worktrees.hydrated, worktrees.state.workers, worktrees.selectWorktree, openRepo, router]);
  useFocusEffect(React.useCallback(() => viewCodingConversation(computerId && activeRepo
    ? { computerId, repoId: activeRepo, workerId: workerId ?? undefined } : undefined), [computerId, activeRepo, workerId]));
  const connState = useStableConnState(
    connStateOf(status, daemonConnected, closeCode, yielded),
  );
  const diagScope = JSON.stringify([activityAccount, computerId]);
  const [inspectedScope, setInspectedScope] = React.useState<string>();
  const diagOpen = inspectedScope === diagScope && !!isSignedIn;
  React.useEffect(() => { setInspectedScope(undefined); }, [diagScope]);
  const provider = worker ? sessionProvider(worker.resume) ?? pendingSwitch(messages)?.to : activeRepo ? providerOf(activeRepo) : undefined;
  const readConnectionDetails = () => {
    if (!isSignedIn || computerAccount !== activityAccount) return;
    const input = getCodeConnection?.(computerId);
    return input && { ...input, provider: provider ?? input.presence?.runtime?.defaults.code };
  };
  const composerRef = React.useRef<LucidComposerHandle>(null);

  // One map holds the worktrees of every repo; the board on screen is only this repo's. Filter
  // by repoId so one repo's workers never render on another's board (or count toward its badge).
  const boardWorkers = React.useMemo(() => {
    if (!activeRepo) return EMPTY_WORKERS;
    const scoped: Record<string, WorkerLane> = {};
    for (const [id, w] of Object.entries(worktrees.state.workers)) {
      if (w.repoId === activeRepo && (!w.computerId || w.computerId === computerId)) scoped[id] = w;
    }
    return scoped;
  }, [worktrees.state.workers, activeRepo, computerId]);
  const menuRepos = React.useMemo(() => {
    const desktop = new Set(desktopWorkspaceRepos(worktrees.state.desktopNavigation,
      computerAccount === activityAccount ? computerId : undefined, closedDesktopRepos));
    const workers = new Map<string, WorkerLane[]>();
    for (const lane of Object.values(worktrees.state.workers)) {
      if (lane.computerId !== computerId || lane.archived || !desktop.has(lane.repoId)) continue;
      const repoWorkers = workers.get(lane.repoId) ?? [];
      repoWorkers.push(lane);
      workers.set(lane.repoId, repoWorkers);
    }
    const ids = [...new Set([...openRepos, ...desktop])];
    const labels = ids.map(shortRepo);
    return ids.map((id, index) => ({ id, label: labels.indexOf(labels[index]!) === labels.lastIndexOf(labels[index]!) ? labels[index]! : id,
      desktopWorktrees: workers.get(id) }));
  }, [worktrees.state.desktopNavigation, worktrees.state.workers, computerAccount, activityAccount, computerId, closedDesktopRepos, openRepos]);
  const hasOpenWorktrees = Object.values(boardWorkers).some((lane) => !lane.archived);

  const [showWheel, setShowWheel] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [prSheetOpen, setPrSheetOpen] = React.useState(false);
  const [overviewTarget, setOverviewTarget] = React.useState<string | null>(null);
  const overviewKey = `${computerId}:${draftKey}`;
  const overviewOpen = overviewTarget === overviewKey;
  const overview = useConversationOverview({ open: overviewOpen, repoId: activeRepo, workerId,
    revision: workerId ? undefined : activeRepo ? checkoutContexts[activeRepo]?.revision : undefined });
  const { setOverview } = worktrees;
  const savedOverview = overview.data?.overview;
  React.useEffect(() => {
    if (workerId && savedOverview) setOverview(workerId, savedOverview);
  }, [workerId, savedOverview, setOverview]);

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
  const activeMode: WorkspaceMode = workerId ? 'worktree' : 'in-place';
  const inPlace = React.useMemo(() => inPlaceSupportOf(activeRow), [activeRow]);
  const activePrs = activeRepo ? prs[activeRepo] : undefined;
  // GitHub's artwork for the actions menu's Repository and PR rows, resolved once per appearance.
  const githubMarkUri = useGitHubMarkUri(scheme);
  const prMarkUri = usePullRequestMarkUri(scheme);
  // The PR whose head is this session's branch — the "this work" PR. When it exists the session
  // actions fab goes yellow, the way the old branch-PR chip showed its #number in yellow.
  const activeBranchPr = React.useMemo(
    () =>
      (worker?.branch ?? activePrs?.branch)
        ? activePrs?.prs.find((p) => p.headRefName === (worker?.branch ?? activePrs.branch))
        : undefined,
    [activePrs, worker?.branch],
  );

  // Pull the repo's open PRs when the tab gains focus (or the active repo/mode changes while
  // focused), so the chip reflects the session you're looking at. Cheap and daemon-gated.
  useFocusEffect(
    React.useCallback(() => {
      if (activeRepo) refreshPrs(activeRepo, 'in-place');
    }, [activeRepo, activeMode, refreshPrs]),
  );
  // And once a turn finishes — Lucid may have just opened a PR — refresh so the chip appears
  // without a manual re-focus. Fires only on the streaming → settled edge.
  const prevSending = React.useRef(sending);
  React.useEffect(() => {
    if (prevSending.current && !sending && activeRepo)
      refreshPrs(activeRepo, 'in-place');
    prevSending.current = sending;
  }, [sending, activeRepo, activeMode, refreshPrs]);

  const [mainError, setMainError] = React.useState<string>();
  const [preparedMain, setPreparedMain] = React.useState<{ repoId: string; computerId?: string }>();
  const mainReady = !!activeRepo && modeFor(activeRepo) === 'in-place' &&
    preparedMain?.repoId === activeRepo && preparedMain.computerId === computerId;
  React.useEffect(() => {
    if (workerId || !activeRepo || !hydrated || (sending && modeFor(activeRepo) !== 'in-place') || inPlace !== 'allowed') return;
    let alive = true;
    void prepareMainCheckout(activeRepo).then(
      () => {
        if (alive) {
          setPreparedMain({ repoId: activeRepo, computerId });
          setMainError(undefined);
          void worktrees.refreshWorkers();
        }
      },
      (error) => {
        if (alive) setMainError((error as Error).message);
      },
    );
    return () => {
      alive = false;
    };
  }, [workerId, activeRepo, computerId, hydrated, sending, inPlace, daemonConnected, status, modeFor, prepareMainCheckout, worktrees.refreshWorkers]);
  const recovery = workerId ? worktrees.historyRefresh : mainHistoryRefresh;
  const recoveryScope = activeRepo && historyKey(activityAccount, computerId, activeRepo, workerId ?? undefined);
  const olderHistory = useOlderHistory(workerId ? worktrees.historyPages : mainPages,
    activeRepo && computerId && (workerId ? !!worker?.registered : mainReady)
      ? historyKey(activityAccount, computerId, activeRepo, workerId ?? undefined) : undefined,
    workerId ? '0' : activeRepo ? checkoutContexts[activeRepo]?.revision : undefined);
  const emptyNote: EmptyNote | undefined = worker ? (
    worker.setupState === 'setup_failed' || worker.setup === 'failed' ||
    (worker.detail && (worker.status === 'failed' || worker.status === 'blocked')) ? {
      title: worker.title,
      body: worker.setup === 'failed' ? `The setup command did not finish.\n\n${worker.detail ?? ''}`.trim()
        : worker.detail ?? 'The worktree could not be prepared. Retry setup to continue.',
      ...(worker.setupState === 'setup_failed' ? { action: { label: 'Retry setup', onPress: () => worktrees.retrySetup(worker.workerId) } }
        : worker.setup === 'failed' ? { action: { label: 'Run setup again', onPress: () => void worktrees.runSetup(worker.workerId) } } : {}),
  } : undefined) : mainError || inPlace === 'denied' ? {
    title: 'Main',
    body:
      mainError ?? 'This computer allows work in isolated worktrees. Create one from the workspace menu.',
  } : undefined;
  const submit = React.useCallback(
    async (prompt: string, images?: ComposerImage[], later?: string, reply?: CodeReplyDraft): Promise<string | false> => {
      if (!activeRepo) return false;
      if (!reply && useComputerDraftStore.getState().drafts[draftKey]?.codeReply) {
        Alert.alert('Reply from the composer', 'Send your tagged reply from the composer, or remove the reference.');
        return false;
      }
      if (Platform.OS === 'ios' && shellDraftCommand(prompt) !== undefined) {
        Alert.alert('Shell command', 'Enter the command in the composer and choose Run command.');
        return false;
      }
      if (workerId) {
        const request = await worktrees.sendToWorker(activeRepo, workerId, prompt, undefined, images, later, reply);
        return request ?? false;
      }
      if (inPlace === 'denied') {
        Alert.alert('Main checkout', 'This computer allows work in isolated worktrees. Create one from the workspace menu.');
        return false;
      }
      // A checkout that is not ready yet is prepared again when the queued message sends.
      return code(activeRepo, prompt, activeRow?.branch, images, later ?? (mainReady ? undefined : mainError ?? 'Preparing Main checkout…'), reply);
    },
    [activeRepo, workerId, worktrees.sendToWorker, mainReady, inPlace, mainError, code, activeRow, draftKey],
  );

  const taskLinks = React.useMemo(() => createCodeTaskLinks(
    // Check access with the signed-in API even when the task list uses local sync.
    (id, signal) => apiClient(`/api/tasks/${id}`, { signal }),
    reason => Alert.alert('Could not open task', reason === 'invalid' ? 'This Lucidity link is invalid.'
      : reason === 'unavailable' ? 'This task was deleted or your account does not have access.'
      : reason === 'ambiguous' ? 'This identifier matches tasks in more than one project.'
      : 'Check your connection and try again.'),
    taskIdentifierResolver((path, signal) => apiClient(path, { signal })),
  ), []);

  // Voice (#290/#291): mirror the Lucid tab — one mic in the composer, no mode toggle. Talk → the
  // coding reply is spoken (code fences are stripped to "(code)", so it reads the prose, not the
  // diff); type → silent. Barge-in: starting to talk silences any reply mid-sentence. Dictation
  // routes through `submit`, same as a typed turn. Only live with a repo open.
  // Only the selected, focused conversation owns the microphone.
  const [focused, setFocused] = React.useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => {
        taskLinks.cancel();
        setFocused(false);
      };
    }, [taskLinks]),
  );
  const checkout = activeRepo ? checkoutContexts[activeRepo] : undefined;
  const workspaceTarget = activeRepo && computerId
    ? workerId
      // Registered worktree IDs have a fixed editor revision. Main's revision can change on clear.
      ? worker?.computerId === computerId && worker.repoId === activeRepo && worker.registered && !worker.archived
        ? { repoId: activeRepo, workerId, revision: '0' }
        : undefined
      : checkout?.computerId === computerId ? { repoId: activeRepo, revision: checkout.revision } : undefined
    : undefined;
  useViewedLanConversation(workspaceTarget);
  const allowTaskLinks = !!isSignedIn && !!activityAccount && activityAccount === computerAccount &&
    focused && !wheelVisible && !overviewOpen;
  React.useLayoutEffect(() => taskLinks.cancel,
    [taskLinks, allowTaskLinks, activityAccount, computerId, draftKey, workspaceTarget?.revision]);
  // Issue numbers belong to the conversation's own repository, and only a trusted GitHub page names it.
  const repoHtmlUrl = activeRow?.htmlUrl;
  const codeReferences = React.useMemo(() => ({ repository: githubRepository(repoHtmlUrl) }), [repoHtmlUrl]);
  const shell = useShellCommands({
    enabled: Platform.OS === 'ios' && focused && !!activityAccount && activityAccount === computerAccount,
    target: workspaceTarget,
    writable: !!workspaceTarget && !archiving && !preparing &&
      (workerId ? worker?.setupState === 'ready' && !worker.setup : mainReady && inPlace === 'allowed'),
    label: workerId ? worker?.shortName ?? worker?.title ?? 'this worktree' : 'Main',
  });
  const codeReply = useCodeMessageReply(draftKey, workspaceTarget && activityAccount && activityAccount === computerAccount && computerId
    ? { ...workspaceTarget, account: activityAccount, computer: computerId }
    : undefined);
  const dictationKey = activityAccount && activityAccount === computerAccount && computerId && workspaceTarget
    ? JSON.stringify(['code-dictation', computerId, draftKey, workspaceTarget.revision]) : undefined;
  const voiceScopeKey = focused && dictationKey ? JSON.stringify([activityAccount, dictationKey]) : undefined;
  const liveVoiceScope = React.useRef<string | undefined>(undefined);
  React.useLayoutEffect(() => {
    liveVoiceScope.current = voiceScopeKey;
    return () => { liveVoiceScope.current = undefined; };
  }, [voiceScopeKey]);
  const recordingScope = React.useRef<{ account: string; computerId: string; draftKey: string; recoveryKey: string; scopeKey: string; submit: typeof submit } | undefined>(undefined);
  const [spoken, setSpoken] = React.useState<{ scopeKey: string; requestId: string }>();
  const speak = useSpeakReply({ messages, codeRequestId: spoken?.scopeKey === voiceScopeKey ? spoken?.requestId : undefined });
  const stopSpeaking = speak.stop;
  React.useEffect(() => stopSpeaking, [voiceScopeKey, stopSpeaking]);
  const draft = useComputerDraftStore(state => state.drafts[draftKey]);
  const recoveredDictation = useComputerDraftStore(state => dictationKey ? state.drafts[dictationKey]?.text : undefined);
  React.useEffect(() => {
    const store = useComputerDraftStore.getState();
    if (voiceScopeKey && dictationKey && recoveredDictation && store.account === activityAccount)
      store.restoreCodeDraft(draftKey, dictationKey);
  }, [activityAccount, dictationKey, draft, draftKey, recoveredDictation, voiceScopeKey]);
  const voiceInput = useVoiceInput({
    enabled: voiceMode && !!voiceScopeKey,
    onFinal: (t) => {
      const original = recordingScope.current;
      recordingScope.current = undefined;
      if (!original) return;
      const current = () => liveVoiceScope.current === original.scopeKey &&
        useComputerDraftStore.getState().account === original.account &&
        useComputerStore.getState().presence?.computer?.id === original.computerId;
      void submitCodeDictation(t, {
        current,
        submit: original.submit,
        preserve: text => keepCodeDictation(original.account, original.draftKey, original.recoveryKey, text),
        speak: requestId => setSpoken({ scopeKey: original.scopeKey, requestId }),
        failed: error => {
          if (current() && error) Alert.alert('Could not send dictation', error instanceof Error ? error.message : 'Your draft is kept.');
        },
      }).catch(() => Alert.alert('Could not save dictation', 'Check the original conversation and try again.'));
    },
    onRecordingStart: () => {
      recordingScope.current = activityAccount && computerId && dictationKey && voiceScopeKey
        ? { account: activityAccount, computerId, draftKey, recoveryKey: dictationKey, scopeKey: voiceScopeKey, submit }
        : undefined;
      setSpoken(undefined);
      speak.stop(); // barge-in: silence an auto-spoken reply…
      void stopAloud(); // …and a manual long-press "Speak" too
    },
  });
  React.useEffect(() => {
    if (voiceInput.error) Alert.alert('Voice', voiceInput.error);
  }, [voiceInput.error]);

  const leaveConversation = () => {
    setOverviewTarget(null);
    voiceInput.closeSession();
    speak.stop();
    setSpoken(undefined);
    composerRef.current?.dismissKeyboard();
  };
  const openWorker = (id: string | null) => {
    if (!activeRepo) return;
    leaveConversation();
    worktrees.selectWorktree(activeRepo, id);
  };
  const switchRepo = (repoId: string) => {
    leaveConversation();
    openRepo(repoId);
  };
  const newWorker = () => {
    if (!activeRepo) return;
    leaveConversation();
    worktrees.createWorker(activeRepo);
  };
  const workspaceMenu: WorkspaceMenuProps = {
    repoId: activeRepo ?? undefined,
    repoLabel: activeRepo ? shortRepo(activeRepo) : undefined,
    selectedWorker: workerId,
    workers: Object.values(boardWorkers),
    onMain: () => openWorker(null),
    onWorker: openWorker,
    onNewWorker: newWorker,
    repos: menuRepos,
    attention: attentionList,
    onRepo: switchRepo,
    onRepoWorkspace: (repoId, workerId) => {
      const current = useComputerStore.getState();
      if (current.account !== activityAccount || current.presence?.computer?.id !== computerId) return;
      worktrees.selectWorktree(repoId, workerId);
      switchRepo(repoId);
    },
    onChooseRepo: () => {
      leaveConversation();
      setShowWheel(true);
    },
  };

  // While focused with a repo open the user is viewing it — clears its attention dot;
  // re-runs when the open repo changes. null off-tab, and on the wheel only when it's the root
  // (no session behind it). Opened over a live session the wheel is just an overlay — one tap
  // from the transcript it covers — so viewing stays put: the tab-bar accessory shouldn't slide
  // up to narrate a chat the user never left, and that chat's own reply shouldn't raise an
  // attention dot for a screen they're still on.
  useFocusEffect(
    React.useCallback(() => {
      setViewing(workerId ? null : activeRepo);
      worktrees.setViewingWorker(workerId);
      return () => { setViewing(null); worktrees.setViewingWorker(null); };
    }, [setViewing, activeRepo, workerId, worktrees.setViewingWorker]),
  );

  // The selected conversation owns the tab bar Stop action.
  useRegisterChatStop(sending && focused, () => {
    if (workerId) worktrees.stopWorker(workerId);
    else if (activeRepo) stop(activeRepo);
  });

  return (
    <View
      style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}
    >
      <Stack.Screen
        options={{
          title: activeRepo ? shortRepo(activeRepo) : 'Code',
          // The header identifies the same workspace as the switcher.
          headerTitle: () => (
            <HeaderTitle
              title={activeRepo ? shortRepo(activeRepo) : 'Code'}
              subtitle={
                activeRepo
                  ? workerId
                    ? worktreeDisplayName(worker)
                    : `Main${activeRow?.branch ? ` · ${activeRow.branch}` : ''}`
                  : null
              }
              scheme={scheme}
            />
          ),
          headerShown: !wheelVisible,
          headerBackVisible: false,
          // Transparent bar the transcript scrolls under. The fade over the content passing
          // beneath it is drawn by the SwiftUI scroll view itself (iOS 26's scroll-edge effect):
          // it needs nothing from us and is unaffected by this bar's appearance, which is why the
          // hand-rolled progressive-blur strip this screen used to stack on top of it is gone.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          headerLeft: () => (
            <DiagDot
              onPress={() => setInspectedScope(diagScope)}
              getSnapshot={getSnapshot}
              getCodeConnection={readConnectionDetails}
              restoringWorkspaces={focused && worktrees.restoringWorkspaces}
            />
          ),
          ...getOverviewHeaderOptions(activeRepo ? () => {
            Keyboard.dismiss();
            setOverviewTarget(overviewKey);
          } : undefined),
        }}
      />
      <ChatGlow active={sending && !archiving && !preparing} scheme={scheme} />
      <ChatGlow key={`archive:${workerId ?? 'main'}`} active={archiving} scheme={scheme} variant="archive" />
      <ChatGlow key={`create:${workerId ?? 'main'}`} active={preparing && !archiving} scheme={scheme} variant="create" />
      <ChatBeam thinking={sending && !archiving && !preparing} scheme={scheme} />
      {!wheelVisible ? (
        // No outer paddingTop: the surface fills to the top so its scroll extends UNDER the
        // transparent header; `topInset` clears the first row (see ChatSurface). The scroll view
        // fades its own content out as it passes beneath the bar.
        <CodeTaskLinkContext.Provider value={allowTaskLinks ? taskLinks.open : null}>
        <CodeReferenceContext.Provider value={codeReferences}>
          <ChatSwitchTransition key={draftKey} scheme={scheme}>
            {(onReady) => <ChatSurface
            onReady={onReady}
            commandSessionId={worker?.resume ?? (!workerId && activeRepo ? sessionIds[activeRepo] : undefined)}
            commandContext={
              activeRepo ? { repoId: activeRepo, mode: activeMode, ...(workerId ? { workerId } : {}) } : undefined
            }
            draftKey={draftKey}
            supportsImages
            feature="code"
            provider={provider}
            onContinueWith={
              workerId ? (to) => worktrees.continueWith(workerId, to) : activeRepo ? (to) => continueWith(activeRepo, to) : undefined
            }
            composerRole="code"
            messages={messages}
            olderHistory={olderHistory}
            historyRefresh={recovery.scope === recoveryScope ? recovery : undefined}
            codeReply={codeReply}
            shell={Platform.OS === 'ios' && activeRepo ? shell : undefined}
            emptyHint=""
            emptyTip={emptyNote ? undefined : workerId
              ? 'Ask Lucid to review your changes'
              : 'Try a worktree for independent work'}
            emptyNote={emptyNote}
            placeholder={
              !activeRepo
                ? 'Pick a repo…'
                : workerId
                  ? 'You are working in a worktree'
                  : 'You are working in main checkout'
            }
            onSubmit={async (...args) => (await submit(...args)) ? undefined : false}
            onSteer={stoppableTurn(messages)
              ? workerId ? (text, turnId) => worktrees.steer(workerId, text, turnId) : activeRepo ? (text, turnId) => steer(activeRepo, text, turnId) : undefined
              : undefined}
            onSteerQueued={
              workerId ? (id) => worktrees.steerQueued(workerId, id) : activeRepo ? (id) => steerQueued(activeRepo, id) : undefined
            }
            onResumeQueued={
              workerId ? (id) => worktrees.resumeQueued(workerId, id) : activeRepo ? (id) => resumeQueued(activeRepo, id) : undefined
            }
            onStop={() => {
              if (workerId) worktrees.stopWorker(workerId);
              else if (activeRepo) stop(activeRepo);
            }}
            onReview={(id) => { if (activeRepo) router.push({ pathname: '/code-recovery/[id]', params: { id, repoId: activeRepo, ...(workerId ? { workerId } : {}) } }); }}
            onResend={workerId && activeRepo ? (id) => {
              void worktrees.sendToWorker(activeRepo, workerId, promptFor(messages, id), id).catch(error =>
                Alert.alert('Could not send', error instanceof Error ? error.message : 'Try again.'));
            } : activeRepo ? (id) => resend(activeRepo, id) : undefined}
            onDropQueued={
              workerId ? (id) => worktrees.dropQueued(workerId, id) : activeRepo ? (id) => dropQueued(activeRepo, id) : undefined
            }
            sending={sending}
            composerRef={composerRef}
            scheme={scheme}
            dark={dark}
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
              voiceMode && voiceScopeKey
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
                // Keep the menus unwrapped so ChatSurface can arrange them in this order.
                <>
                  <WorkspaceMenu {...workspaceMenu} />
                  <SessionActionsMenu
                    closeLabel={workerId ? 'Archive' : 'Close'}
                    machine={machine}
                    githubBase={activeRow?.htmlUrl}
                    githubMarkUri={githubMarkUri}
                    prMarkUri={prMarkUri}
                    pr={{
                      number: activeBranchPr?.number,
                      onPress: () => setPrSheetOpen(true),
                    }}
                    onSettings={() => {
                      leaveConversation();
                      router.push({ pathname: '/repo-settings', params: { repoId: activeRepo } });
                    }}
                    onShare={() =>
                      void shareConversation(messages, `${shortRepo(activeRepo)} - ${worker?.title ?? 'Main'}`)
                    }
                    clearLabel="Clear"
                    clearDisabled={!!workerId && workerClearDisabled}
                    onClear={() => {
                      if (workerId) {
                        if (workerClearDisabled) return;
                        void submit('/clear').then(result => {
                          if (!result) Alert.alert('Could not clear worktree', 'The Clear command was not queued.');
                        }).catch(error => Alert.alert('Could not clear worktree', error instanceof Error ? error.message : 'Try again.'));
                        return;
                      }
                      void clearSession(activeRepo);
                      composerRef.current?.setText('', { focus: false });
                    }}
                    onClose={workerId || !hasOpenWorktrees ? () => {
                      leaveConversation();
                      if (workerId) void worktrees.removeWorker(workerId);
                      else closeSession(activeRepo);
                    } : undefined}
                  />
                </>
              ) : null
            }
            />}
          </ChatSwitchTransition>
        </CodeReferenceContext.Provider>
        </CodeTaskLinkContext.Provider>
      ) : null}
      <StatusBanner
        state={connState}
        activityLabel={lifecycleActivity ?? (archiving
          ? 'Archiving worktree…'
          : worker?.setupState === 'creating'
          ? 'Preparing worktree…'
          : worker?.setup === 'running' ? 'Running worktree setup…' : undefined)}
        machine={machine}
        topInset={headerHeight}
        onReconnect={reconnect}
        colorScheme={scheme}
      />
      <RoomDiagnostics key={diagScope}
        focusRequestId={messages.findLast((message) => message.requestId)?.requestId}
        visible={diagOpen}
        onClose={() => setInspectedScope(undefined)}
        getSnapshot={getSnapshot}
        getCodeConnection={readConnectionDetails}
        getDiagLog={getDiagLog}
        getLedger={getLedger}
        sendIncident={sendIncident}
        scheme={scheme}
        colors={colors}
      />
      <ConversationOverviewSheet key={overviewKey}
        visible={overviewOpen} label={worker?.title ?? 'Main'} repoLabel={activeRepo ?? ''}
        overview={savedOverview ?? worker?.overview} status={overview.data?.status}
        loading={overview.loading} notice={overview.notice}
        onOpenSources={sources => {
          if (!activeRepo || !computerId || !computerAccount) return;
          setOverviewTarget(null);
          router.push({ pathname: '/(tabs)/(code)/sources', params: {
            repoId: activeRepo, ...(workerId ? { workerId } : {}), sources: JSON.stringify(sources),
            computer: computerId, account: computerAccount,
          } });
        }}
        onRetry={overview.retry} onClose={() => setOverviewTarget(null)} />
      {wheelVisible ? (
        <RepoWheel
          items={wheelItems}
          active={activeRepo ?? ''}
          busy={attentionList}
          dismissible={activeRepo != null}
          onPick={(id) => {
            setShowWheel(false);
            if (id === NEW_REPO) setCloneOpen(true);
            else switchRepo(id);
          }}
          onClose={() => setShowWheel(false)}
        />
      ) : null}
      {wheelVisible && !activeRepo && menuRepos.length > 0 ? (
        <View style={{ position: 'absolute', right: 20, bottom: insets.bottom + chrome.bottom + 52, zIndex: 3 }}>
          <StandaloneWorkspaceMenu {...workspaceMenu} />
        </View>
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
        result={activePrs ? { ...activePrs, branch: worker?.branch ?? activePrs.branch } : undefined}
        dark={dark}
      />
    </View>
  );
}
