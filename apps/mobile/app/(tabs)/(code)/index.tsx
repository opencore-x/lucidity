import * as React from 'react';
import { Alert, Linking, View } from 'react-native';
import type { WorkspaceMode } from '@lucidity/shared';
import { Stack, useFocusEffect, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image, Menu, Section, Button, ControlGroup, Text as UIText } from '@expo/ui/swift-ui';
import { resizable, frame, disabled, bold } from '@/lib/ui/modifiers';
import { ChatBeam } from '@/components/native/ChatBeam';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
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
import { PrListSheet } from '@/components/native/PrIndicator';
import { FleetBoard, type LeadNote } from '@/components/native/FleetBoard';
import { clampTitle, decideRoute } from '@/hooks/fleetLead';
import { useFleetAttentionStore } from '@/stores/fleetAttentionStore';
import { useRegisterChatStop } from '@/stores/chatStopStore';
import { useFleetState } from '@/hooks/useFleetContext';
import type { WorkerLane } from '@/hooks/useFleet';
import {
  useGitHubMarkUri,
  usePullRequestMarkUri,
  MARK_BOX,
} from '@/components/native/GitHubMark';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import type { ComposerImage } from '@/lib/imageAttachments';
import { layout } from '@/lib/layout';
import { hostLabelAtStart } from '@/lib/hostLabel';
import { BAR_RESERVED } from '@/components/tabbar/constants';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';

const NEW_REPO = '__new__';
// Stable empty roster so the board doesn't re-render on every fleet change when no repo is open.
const EMPTY_WORKERS: Record<string, WorkerLane> = {};

/**
 * What the Mac has said about coding in a checkout (#121). The daemon answers `repos` with
 * `allowInPlace` per repo, so the three real answers are distinguishable — and must be, because
 * they look identical from a single boolean:
 *
 * - `allowed` / `denied`: the daemon told us, either way.
 * - `unsupported`: it answered, but predates the field. The option can't work until it's
 *   rebuilt, and hiding it here is how you spend an evening wondering where the feature went.
 * - `unknown`: it hasn't answered yet (socket opening, daemon offline). Nothing to act on.
 */
type InPlaceSupport = 'allowed' | 'denied' | 'unsupported' | 'unknown';

function inPlaceSupportOf(row: { allowInPlace?: boolean } | undefined): InPlaceSupport {
  if (!row) return 'unknown';
  if (row.allowInPlace === true) return 'allowed';
  if (row.allowInPlace === false) return 'denied';
  return 'unsupported'; // a daemon from before #121 — it never sends the field
}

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
}: {
  repos: string[];
  active: string;
  attention: string[]; // sessions with an unseen finished reply (ready for review)
  hasAttention: boolean; // any background reply is waiting → tint the FAB icon yellow
  scrim: string; // faint disc behind the glass so text stops bleeding through (see FAB_SCRIM)
  onSwitch: (id: string) => void;
  onNew: () => void;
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
      }>
      {/* Short names to fit the menu width; a dot marks state. */}
      <Section title="Sessions">
        {repos.map((r) => (
          <Button
            key={r}
            label={shortRepo(r)}
            systemImage={sessionDot(r, active, attention)}
            onPress={() => onSwitch(r)}
          />
        ))}
      </Section>
      <Button label="New conversation" systemImage="plus" onPress={onNew} />
    </Menu>
  );
}

/**
 * The session's own controls, on their own glass FAB below the session one: where this session
 * works (#121), where its code lives on GitHub, then a compact icon row of Close · Clear · Share.
 * Everything here acts on the open session, and none of it is something you reach for often —
 * which is why it isn't in the way of switching sessions.
 *
 * GitHub used to be a third fab of its own, an Octocat that turned yellow when the branch had an
 * open PR. Three stacked circles over a transcript is an Android idiom; iOS collapses this kind of
 * thing into one control with sections. The octocat survives as the Repository row's icon and the
 * yellow moved onto this fab's `ellipsis` — a template SF Symbol, so it tints at render time and
 * needs no pre-recolored asset. Yellow means the same thing on both fabs (this one and the session
 * switcher): something here wants you.
 */
function SessionActionsMenu({
  mode,
  inPlace,
  scrim,
  machine,
  githubBase,
  githubMarkUri,
  prMarkUri,
  branchPrNumber,
  onOpenPrs,
  onSelectWorkspace,
  onShare,
  onClear,
  onClose,
}: {
  mode: WorkspaceMode; // where the open session's turns run (#121)
  inPlace: InPlaceSupport; // what the Mac has said about coding in a checkout
  scrim: string; // faint disc behind the glass so text stops bleeding through (see FAB_SCRIM)
  /** Hostname the daemon advertises on presence — titles the workspace section. */
  machine?: string | null;
  /** `https://github.com/owner/repo`, when the repo's `origin` is a github.com remote. */
  githubBase?: string;
  /** Local file URI for the Octocat, or null on the frame before it resolves. */
  githubMarkUri: string | null;
  /** Same, for octicons' git-pull-request. */
  prMarkUri: string | null;
  /** The open PR whose head is the session's branch, if any — tints this fab yellow and names the
   *  number on the Pull requests row, the way the old branch-PR chip showed its #number. */
  branchPrNumber?: number;
  /** Opens the in-app open-PR list (the Code screen owns the sheet + its data). */
  onOpenPrs: () => void;
  onSelectWorkspace: (mode: WorkspaceMode) => void;
  onShare: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const prOpen = branchPrNumber != null;
  return (
    <Menu
      label={
        <Image
          systemName="ellipsis"
          size={FAB_ICON_SIZE}
          color={prOpen ? YELLOW : ACCENT}
          modifiers={fabGlass(FAB_DIAMETER, scrim)}
        />
      }>
      {/* Jump to the repo on GitHub, because navigating there in the GitHub app is painfully slow.
          Repository and Issues open the web pages, which need the base URL the daemon derives from
          the repo's `origin` remote; until that arrives — an older daemon, or a repo with no
          github.com remote — they're disabled rather than hidden, so the menu keeps a stable shape.
          Pull requests opens the in-app list (fast, and every row deep-links to GitHub).

          First section, so the octocat is the first icon the menu shows — this is the fab's most
          reached-for content, and it's the only section guaranteed to be present (the workspace one
          hides whenever the Mac hasn't offered a choice, which would otherwise leave the menu
          opening on a different row depending on what the daemon said).

          Repository and Pull requests carry GitHub's own artwork as custom label views rather than
          systemImages, which is the only way an image that isn't an SF Symbol can appear on a menu
          row — UIKit renders a row from an image+title pair and flattens the rest of the view. Each
          keeps an SF Symbol branch for the frame before the asset resolves, so if the artwork ever
          comes back missing on a device, those two branches are the whole fallback and GitHubMark
          can go. */}
      <Section title="GitHub">
        {githubMarkUri ? (
          <Button
            modifiers={githubBase ? [] : [disabled(true)]}
            onPress={() => githubBase && void Linking.openURL(githubBase)}>
            <UIText>Repository</UIText>
            <Image
              uiImage={githubMarkUri}
              modifiers={[resizable(), frame({ width: MARK_BOX, height: MARK_BOX })]}
            />
          </Button>
        ) : (
          // The asset is bundled, so this is the rare pre-resolve frame — keep the row's shape with
          // a symbol rather than blanking it. Also the fallback if UIKit won't render the octocat.
          <Button
            label="Repository"
            systemImage="chevron.left.forwardslash.chevron.right"
            modifiers={githubBase ? [] : [disabled(true)]}
            onPress={() => githubBase && void Linking.openURL(githubBase)}
          />
        )}
        {/* Abbreviated once a number is appended: "Pull requests · #191" is wide enough to wrap
            onto a second line, and a menu row that reflows as PRs open and close makes the whole
            menu change height. "Pull requests" alone fits, so only the numbered form contracts.

            This carried `arrow.triangle.branch` — a branch, which is the wrong object and is the
            shape GitHub itself uses for one. The exact glyph is octicons' git-pull-request, so it
            rides in as an image the same way the octocat does; `arrow.triangle.pull` is the nearest
            SF Symbol and covers the pre-resolve frame. Nothing is lost by using the image on this
            row in particular: it is the one row in the section that never disables, so the tinting
            a uiImage gives up (see GitHubMark) was never doing anything here. */}
        {prMarkUri ? (
          <Button onPress={onOpenPrs}>
            <UIText>{prOpen ? `PR · #${branchPrNumber}` : 'Pull requests'}</UIText>
            <Image
              uiImage={prMarkUri}
              modifiers={[resizable(), frame({ width: MARK_BOX, height: MARK_BOX })]}
            />
          </Button>
        ) : (
          <Button
            label={prOpen ? `PR · #${branchPrNumber}` : 'Pull requests'}
            systemImage="arrow.triangle.pull"
            onPress={onOpenPrs}
          />
        )}
        {/* Stays an SF Symbol rather than joining the other two as artwork: this is the row that
            actually disables, and only a template symbol dims with its row. `bold()` is the one
            lever a symbol has against artwork sized in the asset — it thickens the stroke without
            changing the box (measured on this glyph: +38% ink for +3% height). The octicon beside
            it measures out at medium weight, so bold may prove a shade heavy; the exact match is
            the system `font` at `weight: 'medium'`, which means bypassing our DM Sans `font`
            re-export. It also has to be a custom label view, since the `systemImage` prop takes no
            modifiers — and unlike a frame, weight is baked into the UIImage UIKit ends up with, so
            it has a chance of surviving the flattening that eats layout modifiers here. */}
        <Button
          modifiers={githubBase ? [] : [disabled(true)]}
          onPress={() => githubBase && void Linking.openURL(`${githubBase}/issues`)}>
          <UIText>Issues</UIText>
          <Image systemName="smallcircle.circle" modifiers={[bold()]} />
        </Button>
      </Section>
      {/* Where this session works (#121). The nav subtitle spells out the branch, so these two
          only have to name the choice. Switching lives here rather than on the subtitle because a
          custom nav title view is never hit-tested. Hidden only when the Mac has actually refused.

          The two rows are a radio pair: filled disc = live, empty ring = the other. A bare
          `checkmark` on one row and a semantic icon on the other cannot work here — a Button's
          systemImage renders on the menu's TRAILING edge, the same slot a real selection tick
          would occupy, so the tick reads as just another icon and neither row looks chosen.

          Titled with the machine name rather than "Workspace": these two are directories on the
          Mac, and they now share a menu with a GitHub section that is emphatically not local.
          Naming the host the sections differ on ("Mac Mini" over "GitHub") is more concrete than
          "Local", and cheaper than making the reader infer it from the row labels. hostLabel's
          fallback ("Your computer") covers the frames before the daemon introduces itself. */}
      {inPlace !== 'denied' && inPlace !== 'unknown' ? (
        <Section title={hostLabelAtStart(machine)}>
          <Button
            label="Squad"
            systemImage={mode === 'worktree' ? 'largecircle.fill.circle' : 'circle'}
            onPress={() => onSelectWorkspace('worktree')}
          />
          <Button
            label="Solo"
            systemImage={
              mode === 'in-place'
                ? 'largecircle.fill.circle'
                : // A mode the daemon would ignore isn't an option you can pick — say so instead
                  // of offering an empty ring that never fills.
                  inPlace === 'unsupported'
                  ? 'exclamationmark.triangle'
                  : 'circle'
            }
            onPress={() => onSelectWorkspace('in-place')}
          />
        </Section>
      ) : null}
      {/* SwiftUI ControlGroup caps the compact icon row at 3 — a 4th item would spill to its own
          full-width row. These three are exactly the budget. */}
      <ControlGroup>
        <Button label="Close" systemImage="trash" role="destructive" onPress={onClose} />
        <Button label="Clear" systemImage="eraser" onPress={onClear} />
        <Button label="Share" systemImage="square.and.arrow.up" onPress={onShare} />
      </ControlGroup>
    </Menu>
  );
}

export default function CodeScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const router = useRouter();

  const {
    sessions,
    status,
    closeCode,
    yielded,
    daemonConnected,
    machine,
    repos,
    prs,
    refreshPrs,
    modeFor,
    setRepoMode,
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
  const messages = activeRepo != null ? (sessions[activeRepo] ?? EMPTY_MESSAGES) : EMPTY_MESSAGES;
  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode, yielded));
  const [diagOpen, setDiagOpen] = React.useState(false);
  // What the Lead did with the last board message (see `routeFromBoard`).
  const [lead, setLead] = React.useState<LeadNote | null>(null);
  const composerRef = React.useRef<LucidComposerHandle>(null);

  // Fleet pull-back (#344): the tab-bar accessory can ask us to reopen the board from another tab.
  const fleetOpenRequested = useFleetAttentionStore((s) => s.openRequested);
  React.useEffect(() => {
    // The Fleet accessory navigates to this tab first — which pops any open worker screen back to
    // the board — so all that's left here is to clear the one-shot flag.
    if (fleetOpenRequested) useFleetAttentionStore.getState().consumeOpen();
  }, [fleetOpenRequested]);

  // The Lead reads the roster when the message is sent, not when this screen last rendered.
  const fleetRef = React.useRef(fleet.state);
  fleetRef.current = fleet.state;
  // A routing note belongs to the repo it was made in — switching repos shows another board.
  React.useEffect(() => setLead(null), [activeRepo]);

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
    const lanes = Object.values(boardWorkers);
    useFleetAttentionStore.getState().set({
      review: lanes.filter((w) => w.status === 'review').length,
      blocked: lanes.filter((w) => w.status === 'blocked' || w.status === 'failed').length,
      done: fleet.state.phase === 'done',
    });
  }, [boardWorkers, fleet.state.phase]);
  // Per-session composer drafts. The composer is a single shared instance across coding
  // sessions, so without this the text you type in one repo bleeds into the next. `onChangeText`
  // keeps each repo's live draft in this ref (no re-render); the seeding effect below restores
  // the right one whenever the session on screen changes.
  const draftsRef = React.useRef<Record<string, string>>({});
  const [showWheel, setShowWheel] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [prSheetOpen, setPrSheetOpen] = React.useState(false);

  // The wheel lists repos only (no general "Lucid" spoke — that lives on its own tab).
  const wheelItems = React.useMemo(
    () => [
      ...repos.map((r) => ({ id: r.id, label: r.id })),
      { id: NEW_REPO, label: '＋ New repo…' },
    ],
    [repos]
  );
  const attentionList = React.useMemo(
    () => Array.from(needsAttention).filter((id) => id !== ''),
    [needsAttention]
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
    [activeRepo]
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

  // Seed the composer with the on-screen session's saved draft — on every switch, and when the
  // composer remounts after the wheel closes. `focus: false` leaves the keyboard state untouched.
  React.useEffect(() => {
    if (wheelVisible || activeRepo == null) return;
    composerRef.current?.setText(draftsRef.current[activeRepo] ?? '', { focus: false });
  }, [activeRepo, wheelVisible]);

  const activeRow = React.useMemo(
    () => repos.find((r) => r.id === activeRepo),
    [repos, activeRepo]
  );
  const activeMode: WorkspaceMode = activeRepo ? modeFor(activeRepo) : 'worktree';
  // Worktree mode = the radar board (its composer spawns workers, tapping one drills into that
  // worker's own screen). In-place = the familiar single-agent chat inline.
  const showBoard = activeMode !== 'in-place';
  const stopWorker = fleet.stopWorker;
  const inPlace = React.useMemo(() => inPlaceSupportOf(activeRow), [activeRow]);
  const activePrs = activeRepo ? prs[activeRepo] : undefined;
  // GitHub's artwork for the actions menu's Repository and PR rows, resolved once per appearance.
  const githubMarkUri = useGitHubMarkUri(scheme);
  const prMarkUri = usePullRequestMarkUri(scheme);
  // The PR whose head is this session's branch — the "this work" PR. When it exists the session
  // actions fab goes yellow, the way the old branch-PR chip showed its #number in yellow.
  const activeBranchPr = React.useMemo(
    () =>
      activePrs?.branch ? activePrs.prs.find((p) => p.headRefName === activePrs.branch) : undefined,
    [activePrs]
  );

  // Pull the repo's open PRs when the tab gains focus (or the active repo/mode changes while
  // focused), so the chip reflects the session you're looking at. Cheap and daemon-gated.
  useFocusEffect(
    React.useCallback(() => {
      if (activeRepo) refreshPrs(activeRepo, activeMode);
    }, [activeRepo, activeMode, refreshPrs])
  );
  // And once a turn finishes — Lucid may have just opened a PR — refresh so the chip appears
  // without a manual re-focus. Fires only on the streaming → settled edge.
  const prevSending = React.useRef(sending);
  React.useEffect(() => {
    if (prevSending.current && !sending && activeRepo) refreshPrs(activeRepo, activeMode);
    prevSending.current = sending;
  }, [sending, activeRepo, activeMode, refreshPrs]);

  // Confirm a workspace switch before it happens. Both directions end the conversation, so
  // both ask. Only one direction destroys anything: entering worktree mode resets
  // `lucid/<repo>` to HEAD on the next turn, discarding commits Lucid made there in earlier
  // worktree sessions. Leaving it destroys nothing — the worktree and branch stay on disk.
  const switchWorkspace = React.useCallback(
    (next: WorkspaceMode) => {
      if (!activeRepo || next === activeMode) return;
      // An old daemon ignores `mode` entirely, so the turn would quietly run in a worktree while
      // the phone insisted otherwise. Say what's wrong instead of switching to a lie.
      if (next === 'in-place' && inPlace === 'unsupported') {
        Alert.alert(
          'Update the Lucid daemon',
          `${hostLabelAtStart(machine)} is running a version of the Lucid daemon that can't code in a checkout. Rebuild it and restart the service, then try again.`
        );
        return;
      }
      // A turn in flight is already writing to the old workspace, and switching would clear
      // the session out from under it — its commit would land somewhere the UI no longer shows.
      if (sending) {
        Alert.alert(
          'Lucid is working',
          'Wait for this turn to finish, or stop it, before switching workspace.'
        );
        return;
      }
      const branch = activeRow?.branch;
      const [title, message] =
        next === 'in-place'
          ? [
              'Switch to Solo?',
              `Lucid will edit ${branch ?? 'the branch you have checked out'}${machine ? ` on ${machine}` : ''} directly, alongside your uncommitted changes, and leave what it touches uncommitted for you to review.\n\nThis conversation starts over.`,
            ]
          : [
              'Switch to Squad?',
              `Each task you send becomes its own worker — its own branch, its own pull request, tracked on the board. Run several at once, and your checkout stays untouched.\n\nThis conversation starts over, and any commits from earlier Squad runs are discarded.`,
            ];
      Alert.alert(title, message, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: next === 'in-place' ? 'Switch to Solo' : 'Switch to Squad',
          style: next === 'in-place' ? 'default' : 'destructive',
          onPress: () => setRepoMode(activeRepo, next),
        },
      ]);
    },
    [activeRepo, activeMode, activeRow, inPlace, machine, sending, setRepoMode]
  );

  // Whether the workspace is the user's to choose at all — same gate the session menu's radio
  // section uses, so the empty state never offers a switch the menu won't honor.
  const canSwitchWorkspace = inPlace !== 'denied' && inPlace !== 'unknown';

  /**
   * Which mode this session runs in, said out loud on an empty transcript (#353). The mode is the
   * biggest thing about a coding session and it used to live only inside the ellipsis menu, spelled
   * with words ("Solo") that the nav subtitle didn't use ("in place") — so a first-timer had no way
   * to connect the two, or to know a choice existed. This says it where they're already looking,
   * while there's nothing else to read, and gets out of the way the moment they send anything.
   *
   * Solo only. Squad's empty board teaches itself (see <FleetBoard>) and carries the mirror link.
   */
  const emptyNote = React.useMemo<EmptyNote | undefined>(() => {
    if (!activeRepo || activeMode !== 'in-place') return undefined;
    return {
      title: `Solo · Lucid works in ${activeRow?.branch ?? 'your checkout'}`,
      body: `It edits the files you have checked out${machine ? ` on ${machine}` : ''}, alongside your own changes, and leaves them uncommitted for you to review.`,
      action: canSwitchWorkspace
        ? {
            label: 'Switch to Squad — every task gets its own worker, branch and PR',
            onPress: () => switchWorkspace('worktree'),
          }
        : undefined,
    };
  }, [activeRepo, activeMode, activeRow?.branch, machine, canSwitchWorkspace, switchWorkspace]);

  /**
   * Send a coding turn. In-place, we pass the branch the composer is showing as `expectedBranch`,
   * but we no longer stop to confirm when the Mac has moved off it: since #128 an in-place turn
   * commits nothing (it leaves the checkout dirty for review), so a drifted branch is recoverable,
   * not destructive — a blocking dialog was pure friction. The daemon runs on whatever's live and
   * flags `movedFrom`, which the turn bubble surfaces as a quiet non-blocking notice.
   */
  const spawn = fleet.spawn;
  const sendToWorker = fleet.sendToWorker;
  const removeWorker = fleet.removeWorker;

  /**
   * The Lead. A message typed at the board used to have exactly one fate — become a worker — so
   * asking "what did worker 1 say?" spawned a worker that had never met worker 1. Now Lucid reads
   * it against the roster first and either spawns, steers the worker already on that thread, or
   * just answers. It routes EAGERLY (the work starts without asking permission) and shows what it
   * did as a line with a one-tap correction, rather than making every send a decision.
   */
  const routeFromBoard = React.useCallback(
    (repoId: string, prompt: string) => {
      const lanes = Object.values(fleetRef.current.workers);
      // Workers spawned before the Lead existed carry their whole brief as a title, and the note
      // is one line — name them short enough that the correction beside it stays readable.
      const titleOf = (id: string) =>
        clampTitle(fleetRef.current.workers[id]?.title ?? 'that worker');
      // Nothing running → nothing to route between. Skip the round-trip entirely.
      if (lanes.length === 0) {
        setLead(null);
        spawn(repoId, prompt);
        return;
      }
      setLead({ state: 'thinking', text: 'Working out where this goes…' });
      void decideRoute(
        prompt,
        lanes.map((w) => ({
          workerId: w.workerId,
          title: w.title,
          status: w.status,
          lastReply: [...w.messages].reverse().find((m) => m.role === 'lucid' && m.text)?.text,
        })),
      ).then((decision) => {
        if (decision.action === 'answer') {
          setLead({
            state: 'done',
            text: 'Answered — no worker started',
            answer: decision.answer,
            // It read the message as a question. If it misread, the work is one tap away.
            correction: {
              label: 'Make it a task',
              onPress: () => {
                setLead({ state: 'done', text: 'New worker' });
                spawn(repoId, prompt);
              },
            },
          });
          return;
        }
        if (decision.action === 'steer') {
          const { workerId } = decision;
          sendToWorker(repoId, workerId, prompt);
          setLead({
            state: 'done',
            text: `Sent to ${titleOf(workerId)}`,
            correction: {
              label: 'Make it a new worker',
              onPress: () => {
                stopWorker(workerId); // it's already acting on the wrong instruction
                setLead({ state: 'done', text: 'New worker' });
                spawn(repoId, prompt);
              },
            },
          });
          return;
        }
        const spawnedId = spawn(repoId, prompt, decision.title);
        const alt = decision.alternativeWorkerId;
        setLead({
          state: 'done',
          text: `New worker · ${decision.title ?? prompt.split('\n')[0] ?? 'task'}`,
          ...(alt && spawnedId
            ? {
                correction: {
                  label: `Put on ${titleOf(alt)}`,
                  onPress: () => {
                    removeWorker(spawnedId); // stops it too — no agent left running on a misroute
                    sendToWorker(repoId, alt, prompt);
                    setLead({ state: 'done', text: `Sent to ${titleOf(alt)}` });
                  },
                },
              }
            : {}),
        });
      });
    },
    [spawn, sendToWorker, stopWorker, removeWorker]
  );
  const submit = React.useCallback(
    (prompt: string, images?: ComposerImage[]) => {
      if (!activeRepo) return;
      if (activeMode === 'in-place') {
        // In-place = the familiar single-agent chat, inline (one shared checkout, no workers).
        code(activeRepo, prompt, activeRow?.branch, images);
        return;
      }
      // On the board → the Lead decides. New work spawns a worker, a refinement steers the worker
      // already doing it, and a question about the fleet is just answered. Whatever it picks shows
      // as a line you can overrule in one tap. (Images aren't carried into a spawn yet.)
      routeFromBoard(activeRepo, prompt);
    },
    [activeRepo, activeMode, activeRow, code, routeFromBoard]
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
    }, [])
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
    }, [setViewing, activeRepo])
  );

  // Hand this turn's interrupt to the tab bar, which wears it in place of the Lucid mark for as
  // long as the reply runs. Focus-gated: a worker screen pushed on top leaves this board mounted
  // and possibly still streaming, and only one screen can own the capsule.
  useRegisterChatStop(sending && focused, () => {
    if (activeRepo) stop(activeRepo);
  });

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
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
                activeRepo ? workspaceLabel(activeRepo, activeMode, activeRow?.branch) : null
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
          headerLeft: () => <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />,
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
            composerRole="code"
            messages={showBoard ? EMPTY_MESSAGES : messages}
            transcriptOverride={
              showBoard ? (
                <FleetBoard
                  workers={boardWorkers}
                  onSelect={(workerId) =>
                    router.push({
                      pathname: '/worker/[id]',
                      params: { id: workerId },
                    } as unknown as Href)
                  }
                  scheme={scheme}
                  repoLabel={activeRepo ? shortRepo(activeRepo) : 'this repo'}
                  lead={lead}
                  onSwitchSolo={canSwitchWorkspace ? () => switchWorkspace('in-place') : undefined}
                />
              ) : undefined
            }
            emptyHint={
              activeRepo ? `Ask Lucid to work on ${activeRepo} — tap one, or just ask:` : ''
            }
            emptyNote={showBoard ? undefined : emptyNote}
            placeholder={
              activeRepo
                ? activeMode === 'in-place'
                  ? 'Lucid works alongside you'
                  : 'Describe a task — Lucid spins up a worker'
                : 'Pick a repo…'
            }
            onSubmit={submit}
            onChangeText={(t) => {
              if (activeRepo != null) draftsRef.current[activeRepo] = t;
            }}
            onStop={() => {
              if (activeRepo) stop(activeRepo);
            }}
            onResend={activeRepo ? (id) => resend(activeRepo, id) : undefined}
            onDropQueued={activeRepo ? (id) => dropQueued(activeRepo, id) : undefined}
            sending={sending}
            composerRef={composerRef}
            scheme={scheme}
            dark={dark}
            suggestions={showBoard ? undefined : codeSuggestions}
            // The board reads top-down and is short, so sit it right under the header rather than
            // stranding it mid-screen. The header already clears the safe area, so the board needs
            // only a small gap below it — NOT another full `insets.top` (that left ~80px of dead
            // space above the first pill). ChatSurface adds its own +16, so this is the extra.
            topInset={showBoard ? 8 : headerHeight}
            // Just the bar's height above the home indicator — ChatSurface's full-height Host
            // already insets its content by the home-indicator safe area, so the full clearance
            // would double-count it and float the composer a gap above the bar.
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
            fab={
              activeRepo ? (
                // Stacked top→bottom by ChatSurface's fab column: the session switcher, then the
                // session's own controls nearest the thumb. GitHub used to be a third circle on
                // top; it's a section inside the actions menu now. The column stays visible and
                // rides the keyboard (and slides away on scroll), so nothing here fights the
                // composer or transcript.
                <>
                  <SessionMenu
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
                    mode={activeMode}
                    inPlace={inPlace}
                    scrim={FAB_SCRIM[scheme]}
                    machine={machine}
                    githubBase={activeRow?.htmlUrl}
                    githubMarkUri={githubMarkUri}
                    prMarkUri={prMarkUri}
                    branchPrNumber={activeBranchPr?.number}
                    onOpenPrs={() => setPrSheetOpen(true)}
                    onSelectWorkspace={switchWorkspace}
                    onShare={() => void shareConversation(messages, shortRepo(activeRepo))}
                    onClear={() => {
                      clearSession(activeRepo);
                      composerRef.current?.setText('', { focus: false });
                    }}
                    onClose={() => {
                      delete draftsRef.current[activeRepo];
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
