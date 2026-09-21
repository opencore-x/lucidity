import { useComputerAvailability } from '@/stores/computerStore';
import { watchCaptureRegistration } from '@/lib/quickCapture/watch';
import { ComputerConnectionScreen } from './ComputerConnectionScreen';
import {
  agentModelChoices,
  agentEffortChoices,
  effortForModel,
  findAgentModel,
} from '@/lib/agentModels';
import { useAgentModels } from '@/hooks/useAgentModels';
import * as React from 'react';
import { Alert, useWindowDimensions } from 'react-native';
import {
  Host,
  List,
  Section,
  Text,
  Button,
  Picker,
  Toggle,
  ProgressView,
  HStack,
  Spacer,
} from '@expo/ui/swift-ui';
import {
  padding,
  listStyle,
  scrollDismissesKeyboard,
  font,
  foregroundStyle,
  tag,
  pickerStyle,
  labelsHidden,
} from '@/lib/ui/modifiers';
import {
  DELIVERY_CHANNELS,
  type DaemonConfigView,
  type DaemonConfigPatch,
  type WorkspaceMode,
} from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useEnvStore } from '@/stores/envStore';
import { EditableField } from '@/components/native/EditableField';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';

const MUTED_GRAY = '#8E8E93';
const DANGER_RED = '#FF3B30';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const WORKSPACE_FOOTER =
  'Where Lucid codes in a repo you haven’t chosen for yet. Solo continues the work you left uncommitted on your computer, on the branch you have checked out, and leaves its changes uncommitted for you to review. Squad puts every task on its own worker, on its own branch, away from your files. Change any single repo from the menu under its name on the Code tab; sessions already open keep the workspace they started in.';

/** A plain-language read on the model+effort duo's character — the "hint line" under each card,
 *  so the pairing (fast/shallow vs slow/deep) is legible without knowing the internals. It
 *  recomputes as either dial moves. */
function pairHint(model: string, effort: string): string {
  const fastModel = model === 'haiku';
  const slowModel = model === 'opus';
  const heavy = effort === 'xhigh' || effort === 'max' || effort === 'ultra';
  const light = effort === 'low' || effort === 'medium';
  if (fastModel && light) return 'Answers fast — best for a real-time voice back-and-forth.';
  if (slowModel && heavy) return 'The most thorough, but the slowest to start replying.';
  if (heavy) return 'Deeper reasoning, slower to start replying.';
  if (fastModel) return 'Quick to answer.';
  return 'A balance of speed and depth.';
}
const DELIVERY_LABELS: Record<string, string> = {
  macos: 'macOS notification',
  stdout: 'stdout (log)',
};
const RESTART_POLL_MS = 3000;
const RESTART_POLL_TRIES = 12; // ~36s of retries before we ask the user to refresh manually

/** The live (no-restart) fields, committed inline. Scalars only — never `capabilities` —
 *  so an optimistic merge onto the full config view stays type-safe. */
type LivePatch = Pick<
  DaemonConfigPatch,
  | 'chatProvider'
  | 'sttModel'
  | 'codeProvider'
  | 'chatModel'
  | 'chatEffort'
  | 'codeModel'
  | 'codeEffort'
  | 'reflect'
  | 'allowInPlace'
>;

/** The subset of restart-wired fields the screen edits as a deferred draft (committed on
 *  "Save & restart Lucid"). Live fields (model/effort/reflect/allowInPlace) commit inline. */
interface RestartDraft {
  briefingTime: string;
  weeklyReview: boolean;
  weeklyReviewDay: number;
  weeklyReviewTime: string;
  delivery: (typeof DELIVERY_CHANNELS)[number];
  machineName: string;
  timezone: string;
  tasks: boolean;
  memory: boolean;
  automations: boolean;
  agentMode: DaemonConfigView['agentMode'];
}

function draftFrom(c: DaemonConfigView): RestartDraft {
  return {
    briefingTime: c.briefingTime,
    weeklyReview: c.weeklyReview,
    weeklyReviewDay: c.weeklyReviewDay,
    weeklyReviewTime: c.weeklyReviewTime,
    delivery: c.delivery,
    machineName: c.machineName,
    timezone: c.timezone ?? '',
    tasks: c.capabilities.tasks,
    memory: c.capabilities.memory,
    automations: c.capabilities.automations ?? false,
    agentMode: c.agentMode,
  };
}

/** Build a sparse patch of the restart fields that actually changed vs the loaded config.
 *  Empty machineName/timezone are dropped (the wire schema requires non-empty), so a
 *  blanked timezone simply isn't sent rather than erroring. */
function restartPatch(c: DaemonConfigView, d: RestartDraft): DaemonConfigPatch {
  const p: DaemonConfigPatch = {};
  if (d.briefingTime !== c.briefingTime) p.briefingTime = d.briefingTime;
  if (d.weeklyReview !== c.weeklyReview) p.weeklyReview = d.weeklyReview;
  if (d.weeklyReviewDay !== c.weeklyReviewDay) p.weeklyReviewDay = d.weeklyReviewDay;
  if (d.weeklyReviewTime !== c.weeklyReviewTime) p.weeklyReviewTime = d.weeklyReviewTime;
  if (d.delivery !== c.delivery) p.delivery = d.delivery;
  if (d.machineName.trim() && d.machineName.trim() !== c.machineName)
    p.machineName = d.machineName.trim();
  if (d.timezone.trim() && d.timezone.trim() !== (c.timezone ?? '')) p.timezone = d.timezone.trim();
  const caps: NonNullable<DaemonConfigPatch['capabilities']> = {};
  if (d.tasks !== c.capabilities.tasks) caps.tasks = d.tasks;
  if (d.memory !== c.capabilities.memory) caps.memory = d.memory;
  if (d.automations !== !!c.capabilities.automations) caps.automations = d.automations;
  if (Object.keys(caps).length) p.capabilities = caps;
  if (d.agentMode !== c.agentMode) p.agentMode = d.agentMode;
  return p;
}

/**
 * Daemon Settings — read + edit the Lucid daemon's config from the phone over the room
 * socket. Model/effort/reflect/in-place apply live; briefing/weekly schedule, delivery,
 * capabilities, machine name and timezone are wired at boot, so saving them relaunches
 * the daemon ("Save & restart Lucid"). Secrets never leave the Mac. Mounted outside
 * LucidProvider, so it reuses the provider's live socket via `getSharedRoomClient()`.
 */
export default function ComputerSettings() {
  const availability = useComputerAvailability('getConfig');
  return availability.canSend ? <LucidDaemonScreen /> : <ComputerConnectionScreen settings />;
}

function LucidDaemonScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  // The default workspace for a not-yet-chosen repo is a phone-local pref (#121), but it
  // belongs with the rest of the coding config, so it's surfaced here beside Coding model/effort.
  const defaultWorkspaceMode = useEnvStore((s) => s.defaultWorkspaceMode);
  const setDefaultWorkspaceMode = useEnvStore((s) => s.setDefaultWorkspaceMode);

  const [config, setConfig] = React.useState<DaemonConfigView | null>(null);
  const [draft, setDraft] = React.useState<RestartDraft | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [restarting, setRestarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const pollRef = React.useRef<ReturnType<typeof setInterval> | null>(null);

  const applyConfig = React.useCallback((c: DaemonConfigView) => {
    setConfig(c);
    setDraft(draftFrom(c));
    setLoading(false);
    setRestarting(false);
    setError(null);
    // Keep the shared cache (composer model pill) in step with what Settings just read/wrote.
    useDaemonConfigStore.getState().applyServerConfig(c);
  }, []);

  const load = React.useCallback(
    (quiet = false) => {
      const client = getSharedRoomClient();
      if (!client) {
        setError('Open the app first, then reopen this screen.');
        setLoading(false);
        return;
      }
      if (!quiet) setLoading(true);
      client.getConfig(applyConfig, (msg) => {
        setLoading(false);
        setError(msg);
      });
    },
    [applyConfig]
  );

  React.useEffect(() => {
    load();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [load]);

  /**
   * What to say when there is nothing to show. NOT just `error`, because the failure that
   * actually happens most often arrives with an EMPTY message.
   *
   * A socket drop calls `failAll('')` on purpose — the chat transcript must not grow a red
   * "Disconnected" line, the connection toast owns that. This screen is a request/response
   * screen rather than a transcript, and it was branching on the message being truthy, so a
   * drop left it with no spinner, no error and no config: a title bar and an empty screen,
   * which reads as a screen that failed to build rather than as a daemon that isn't there.
   *
   * Not platform-specific, though the Android emulator is where it turned up — its room drops
   * often enough to hit it on nearly every visit.
   */
  const failure = error || (!loading && !config ? "Lucid didn't respond." : null);

  // After a restart-inducing save, the phone's socket stays up but the daemon peer drops
  // and rejoins the room — so poll getConfig until it answers (or we give up and let the
  // user refresh). onConfig via applyConfig clears `restarting` on the first good reply.
  const pollAfterRestart = React.useCallback(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    let tries = 0;
    pollRef.current = setInterval(() => {
      tries += 1;
      const client = getSharedRoomClient();
      if (client) client.getConfig(applyConfig, () => {});
      if (tries >= RESTART_POLL_TRIES && pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
        setRestarting(false);
        setError('Lucid is taking a while to come back. Tap Refresh once it reconnects.');
      }
    }, RESTART_POLL_MS);
  }, [applyConfig]);

  // Commit a live field immediately (no restart). Optimistically reflect it, then reconcile
  // from the daemon's echoed config. Live fields are scalars only (never `capabilities`),
  // so the optimistic merge stays type-safe against the full config view.
  const commitLive = React.useCallback(
    (patch: LivePatch) => {
      const client = getSharedRoomClient();
      if (!client) return;
      setConfig((prev) => (prev ? { ...prev, ...patch } : prev));
      client.setConfig(
        patch,
        false,
        (c) => {
          setConfig(c);
          useDaemonConfigStore.getState().applyServerConfig(c); // reflect into the pill's cache
        },
        (msg) => {
          setError(msg);
          load(true); // re-sync from truth on failure
        }
      );
    },
    [load]
  );

  const patch = config && draft ? restartPatch(config, draft) : {};
  const dirty = Object.keys(patch).length > 0;

  const saveRestart = React.useCallback(() => {
    const client = getSharedRoomClient();
    if (!client || !config || !draft) return;
    const p = restartPatch(config, draft);
    if (Object.keys(p).length === 0) return;
    Alert.alert(
      'Save & restart Lucid?',
      'Applying these changes restarts the Lucid daemon on your computer and cancels any in-progress coding turn.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save & Restart',
          style: 'destructive',
          onPress: () => {
            setSaving(true);
            client.setConfig(
              p,
              true,
              (c, meta) => {
                setSaving(false);
                if (meta.restarting) {
                  setRestarting(true);
                  pollAfterRestart();
                } else {
                  applyConfig(c);
                }
              },
              (msg) => {
                setSaving(false);
                setError(msg);
              }
            );
          },
        },
      ]
    );
  }, [config, draft, applyConfig, pollAfterRestart]);

  const patchDraft = (p: Partial<RestartDraft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  // Puny God (task #330) is real, un-sandboxed machine access, so enabling it takes an
  // explicit risk-ack. Turning it off needs none. The draft still rides the normal
  // "Save & restart Lucid" flow — this only guards the moment of consent.
  const confirmPunyGod = () => {
    Alert.alert(
      'Enable Puny God?',
      `Lucid will be able to run shell commands and read, write, and edit files on your Mac ` +
        `(in ${config?.shellCwd ?? '~/Projects'}) whenever you chat with it. Auto mode still blocks the most ` +
        `destructive commands, but this is real, un-sandboxed access to your machine. Only turn it on if ` +
        `you accept that risk.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Enable',
          style: 'destructive',
          onPress: () => patchDraft({ agentMode: 'auto' }),
        },
      ]
    );
  };

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List
        modifiers={[
          listStyle('insetGrouped'),
          scrollDismissesKeyboard('interactively'),
          padding({ horizontal: gutter }),
        ]}>
        {loading && !config ? (
          <Section>
            <HStack spacing={10}>
              <ProgressView />
              <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>Reading computer settings…</Text>
            </HStack>
          </Section>
        ) : null}

        {failure && !config ? (
          <Section
            footer={
              <Text>
                Make sure Lucidity is running on your computer and signed in to the same account.
              </Text>
            }>
            <Text modifiers={[foregroundStyle('#FF3B30')]}>{failure}</Text>
            <Button onPress={() => load()}>
              <Text modifiers={[foregroundStyle(accent)]}>Retry</Text>
            </Button>
          </Section>
        ) : null}

        {config && draft ? (
          <>
            {restarting ? (
              <Section>
                <HStack spacing={10}>
                  <ProgressView />
                  <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>
                    Restarting Lucid to apply changes…
                  </Text>
                </HStack>
              </Section>
            ) : null}

            {/* ---- Live: applies instantly, no restart ---- */}
            {/* Two model/effort pairs. Chat & Voice is the real-time turn a human waits on (tuned
                for latency); Coding is the heavy, non-interactive work (tuned for depth). */}
            <ModelCard
              title="Chat & Voice"
              blurb="Powers Ask Lucid and voice — the replies you wait on."
              provider={config.chatProvider ?? 'claude'}
              onProvider={(provider) =>
                commitLive({ chatProvider: provider, chatModel: 'default', chatEffort: 'auto' })
              }
              model={config.chatModel}
              effort={config.chatEffort}
              onModel={(a, effort) =>
                commitLive({
                  chatModel: a,
                  ...(effort ? { chatEffort: effort as DaemonConfigView['chatEffort'] } : {}),
                })
              }
              onEffort={(v) => commitLive({ chatEffort: v as DaemonConfigView['chatEffort'] })}
            />
            <ModelCard
              title="Coding"
              blurb="Powers repo coding turns, plus the daily briefing and weekly review."
              provider={config.codeProvider ?? 'claude'}
              onProvider={(provider) =>
                commitLive({ codeProvider: provider, codeModel: 'default', codeEffort: 'auto' })
              }
              model={config.codeModel}
              effort={config.codeEffort}
              onModel={(a, effort) =>
                commitLive({
                  codeModel: a,
                  ...(effort ? { codeEffort: effort as DaemonConfigView['codeEffort'] } : {}),
                })
              }
              onEffort={(v) => commitLive({ codeEffort: v as DaemonConfigView['chatEffort'] })}
            />

            {config.speech ? (
              <Section
                title="Speech recognition"
                footer={
                  <Text>
                    {config.speech.available
                      ? 'Transcribes recordings on this computer. Models download on first use. This choice applies to your next recording.'
                      : (config.speech.reason ??
                        'Speech recognition is unavailable on this computer.')}
                  </Text>
                }>
                <Picker
                  label="Speech model"
                  selection={config.sttModel}
                  onSelectionChange={(value) => commitLive({ sttModel: String(value) })}
                  modifiers={[pickerStyle('menu')]}>
                  {config.speech.models.map((model) => (
                    <Text key={model.id} modifiers={[tag(model.id)]}>
                      {model.label}
                    </Text>
                  ))}
                  {config.sttModel &&
                  !config.speech.models.some((model) => model.id === config.sttModel) ? (
                    <Text modifiers={[tag(config.sttModel)]}>Unavailable model</Text>
                  ) : null}
                </Picker>
              </Section>
            ) : null}

            {watchCaptureRegistration && (
              <Section
                title="Apple Watch"
                footer={
                  <Text>
                    Open Lucidity on your Watch to record a task or instruction. Reconnect after
                    changing computers. Earlier recordings stay with their original connection.
                  </Text>
                }>
                <Button
                  onPress={() => {
                    try {
                      watchCaptureRegistration?.reconnect();
                      Alert.alert(
                        'Watch connection',
                        'Open Lucidity on your Watch. Your connection will refresh when setup completes.'
                      );
                    } catch {
                      Alert.alert('Couldn’t reconnect', 'Unlock your iPhone and try again.');
                    }
                  }}>
                  <Text>Reconnect Watch capture</Text>
                </Button>
              </Section>
            )}
            <Section title="New repo workspace" footer={<Text>{WORKSPACE_FOOTER}</Text>}>
              <Picker
                selection={defaultWorkspaceMode}
                onSelectionChange={(v) => setDefaultWorkspaceMode(v as WorkspaceMode)}
                modifiers={[pickerStyle('segmented')]}>
                <Text modifiers={[tag('worktree')]}>Squad</Text>
                <Text modifiers={[tag('in-place')]}>Solo</Text>
              </Picker>
            </Section>

            <Section
              footer={
                <Text>
                  Reflect lets Lucid update its long-term memory after each briefing. Solo lets a
                  coding turn run in your live checkout instead of spinning up a Fleet. Both apply
                  live.
                </Text>
              }>
              <HStack>
                <Text>Reflect after briefing</Text>
                <Spacer />
                <Toggle
                  isOn={config.reflect}
                  onIsOnChange={(v) => commitLive({ reflect: v })}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
              <HStack>
                <Text>Allow coding in a live checkout</Text>
                <Spacer />
                <Toggle
                  isOn={config.allowInPlace}
                  onIsOnChange={(v) => commitLive({ allowInPlace: v })}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
            </Section>

            {/* ---- Restart-wired: staged in a draft, saved together ---- */}
            <Section
              title="Schedule"
              footer={
                <Text>
                  The daily briefing and weekly review times. Changing these restarts Lucid.
                </Text>
              }>
              <HStack>
                <Text>Briefing time</Text>
                <Spacer />
                <EditableField
                  key={`brief-${config.briefingTime}`}
                  value={draft.briefingTime}
                  onCommit={(t) => patchDraft({ briefingTime: t })}
                  placeholder="08:00"
                />
              </HStack>
              <HStack>
                <Text>Weekly review</Text>
                <Spacer />
                <Toggle
                  isOn={draft.weeklyReview}
                  onIsOnChange={(v) => patchDraft({ weeklyReview: v })}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
              {draft.weeklyReview ? (
                <>
                  <HStack>
                    <Text>Review day</Text>
                    <Spacer />
                    <Picker
                      selection={String(draft.weeklyReviewDay)}
                      onSelectionChange={(v) => patchDraft({ weeklyReviewDay: Number(v) })}
                      modifiers={[pickerStyle('menu')]}>
                      {DAY_NAMES.map((name, i) => (
                        <Text key={name} modifiers={[tag(String(i))]}>
                          {name}
                        </Text>
                      ))}
                    </Picker>
                  </HStack>
                  <HStack>
                    <Text>Review time</Text>
                    <Spacer />
                    <EditableField
                      key={`weekly-${config.weeklyReviewTime}`}
                      value={draft.weeklyReviewTime}
                      onCommit={(t) => patchDraft({ weeklyReviewTime: t })}
                      placeholder="18:00"
                    />
                  </HStack>
                </>
              ) : null}
            </Section>

            <Section
              title="Delivery & identity"
              footer={
                <Text>
                  Where briefings are delivered, and the name this Mac shows in the app. Changing
                  these restarts Lucid.
                </Text>
              }>
              <HStack>
                <Text>Delivery</Text>
                <Spacer />
                <Picker
                  selection={draft.delivery}
                  onSelectionChange={(v) =>
                    patchDraft({ delivery: String(v) as (typeof DELIVERY_CHANNELS)[number] })
                  }
                  modifiers={[pickerStyle('menu')]}>
                  {DELIVERY_CHANNELS.map((d) => (
                    <Text key={d} modifiers={[tag(d)]}>
                      {DELIVERY_LABELS[d] ?? d}
                    </Text>
                  ))}
                </Picker>
              </HStack>
              <HStack>
                <Text>Machine name</Text>
                <Spacer />
                <EditableField
                  key={`machine-${config.machineName}`}
                  value={draft.machineName}
                  onCommit={(t) => patchDraft({ machineName: t })}
                  placeholder="Mac Mini"
                />
              </HStack>
              <HStack>
                <Text>Timezone</Text>
                <Spacer />
                <EditableField
                  key={`tz-${config.timezone ?? ''}`}
                  value={draft.timezone}
                  onCommit={(t) => patchDraft({ timezone: t })}
                  placeholder="Asia/Kolkata"
                />
              </HStack>
            </Section>

            <Section
              title="Capabilities"
              footer={
                <Text>
                  What Lucid’s chat tools may touch. Tasks lets it read and edit your Lucidity
                  tasks, projects and notes; Memory lets it update its own long-term memory.
                  Automations lets it create and manage jobs on this computer. Changing these
                  restarts Lucid.
                </Text>
              }>
              <HStack>
                <Text>Tasks &amp; notes</Text>
                <Spacer />
                <Toggle
                  isOn={draft.tasks}
                  onIsOnChange={(v) => patchDraft({ tasks: v })}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
              <HStack>
                <Text>Automations</Text>
                <Spacer />
                <Toggle
                  isOn={draft.automations}
                  onIsOnChange={(v) => patchDraft({ automations: v })}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
              <HStack>
                <Text>Memory</Text>
                <Spacer />
                <Toggle
                  isOn={draft.memory}
                  onIsOnChange={(v) => patchDraft({ memory: v })}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
            </Section>

            <Section
              title="Puny God"
              footer={
                <Text modifiers={[foregroundStyle(DANGER_RED)]}>
                  Lets Lucid run shell commands and edit files on your Mac (in {config.shellCwd})
                  while you chat, so it can do real agentic work — not just talk. Auto mode still
                  blocks the most destructive commands, but this is real machine access. Only turn
                  it on if you accept the risk. Changing it restarts Lucid.
                </Text>
              }>
              <HStack>
                <Text>Puny God</Text>
                <Spacer />
                <Toggle
                  isOn={draft.agentMode !== 'off'}
                  onIsOnChange={(v) => {
                    if (v) confirmPunyGod();
                    else patchDraft({ agentMode: 'off' });
                  }}
                  modifiers={[labelsHidden()]}
                />
              </HStack>
            </Section>

            {dirty ? (
              <Section
                footer={
                  <Text>These changes are wired at startup, so Lucid restarts to apply them.</Text>
                }>
                <Button
                  onPress={() => {
                    if (!saving) saveRestart();
                  }}>
                  <Text modifiers={[foregroundStyle(saving ? MUTED_GRAY : accent)]}>
                    {saving ? 'Saving…' : 'Save & restart Lucid'}
                  </Text>
                </Button>
              </Section>
            ) : null}

            {/* ---- Read-only ---- */}
            <Section
              title="Machine"
              footer={<Text>These are set in the daemon’s config file on your computer.</Text>}>
              <ReadOnlyRow label="API URL" value={config.apiUrl} />
              <ReadOnlyRow label="Chat port" value={String(config.chatPort)} />
              <ReadOnlyRow label="Headless token" value={config.hasOauthToken ? 'set' : 'none'} />
              <ReadOnlyRow
                label="Repos"
                value={config.repos.length ? config.repos.map((r) => r.id).join(', ') : 'none'}
              />
              <ReadOnlyRow label="Memory vault" value={config.vaultPath} />
              {config.notesPath ? (
                <ReadOnlyRow label="Notes vault" value={config.notesPath} />
              ) : null}
            </Section>

            <Section>
              <Button onPress={() => load()}>
                <Text modifiers={[foregroundStyle(accent)]}>Refresh</Text>
              </Button>
            </Section>
          </>
        ) : null}
      </List>
    </Host>
  );
}

/** One model/effort card (a native grouped Section): a Model menu, an Effort menu, and a footer
 *  that combines the role blurb with a live {@link pairHint}. Both dials apply live (no restart);
 *  the menus show friendly, versioned labels ("Opus 4.8", "Extra") while writing the raw alias. */
function ModelCard({
  provider,
  onProvider,
  title,
  blurb,
  model,
  effort,
  onModel,
  onEffort,
}: {
  provider: 'claude' | 'codex';
  onProvider: (provider: 'claude' | 'codex') => void;
  title: string;
  blurb: string;
  model: string;
  effort: string;
  onModel: (alias: string, effort?: string) => void;
  onEffort: (value: string) => void;
}) {
  const { models, error, loading, refresh } = useAgentModels(provider);
  const choices = agentModelChoices(models, model);
  const selectedModel = findAgentModel(models, model);
  return (
    <Section
      title={title}
      footer={
        <Text>
          {blurb} {pairHint(model, effort)} Defaults apply to new conversations; existing
          conversations keep their provider. {loading ? 'Loading models…' : error}
        </Text>
      }>
      {error ? <Button onPress={refresh} label="Retry model discovery" /> : null}
      <HStack>
        <Text>Provider</Text>
        <Spacer />
        <Picker
          selection={provider}
          onSelectionChange={(value) => {
            if (value !== provider) onProvider(value as 'claude' | 'codex');
          }}
          modifiers={[pickerStyle('menu')]}>
          <Text modifiers={[tag('claude')]}>Claude</Text>
          <Text modifiers={[tag('codex')]}>Codex</Text>
        </Picker>
      </HStack>
      <HStack>
        <Text>Model</Text>
        <Spacer />
        <Picker
          selection={model}
          onSelectionChange={(v) => {
            onModel(
              String(v),
              effortForModel(
                findAgentModel(models, String(v)),
                effort as DaemonConfigView['chatEffort']
              )
            );
          }}
          modifiers={[pickerStyle('menu')]}>
          {choices.map((option) => (
            <Text key={option.id} modifiers={[tag(option.id)]}>
              {option.label}
              {option.isDefault ? ' · Recommended' : ''}
            </Text>
          ))}
        </Picker>
      </HStack>
      <HStack>
        <Text>Effort</Text>
        <Spacer />
        <Picker
          selection={effort}
          onSelectionChange={(v) => onEffort(String(v))}
          modifiers={[pickerStyle('menu')]}>
          {agentEffortChoices(selectedModel, effort).map((e) => (
            <Text key={e.value} modifiers={[tag(e.value)]}>
              {e.label}
            </Text>
          ))}
        </Picker>
      </HStack>
    </Section>
  );
}

function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <HStack>
      <Text>{label}</Text>
      <Spacer />
      <Text modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 15 })]}>{value}</Text>
    </HStack>
  );
}
