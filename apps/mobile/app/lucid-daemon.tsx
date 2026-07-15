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
  EFFORT_LEVELS,
  DELIVERY_CHANNELS,
  type DaemonConfigView,
  type DaemonConfigPatch,
} from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { EditableField } from '@/components/native/EditableField';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';

const MUTED_GRAY = '#8E8E93';

// The three model aliases we surface in the picker. The daemon accepts any string, so if
// the machine is set to something else we splice it in so the picker still reflects truth.
const MODEL_OPTIONS = ['opus', 'sonnet', 'haiku'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DELIVERY_LABELS: Record<string, string> = {
  macos: 'macOS notification',
  stdout: 'stdout (log)',
};
const RESTART_POLL_MS = 3000;
const RESTART_POLL_TRIES = 12; // ~36s of retries before we ask the user to refresh manually

/** The live (no-restart) fields, committed inline. Scalars only — never `capabilities` —
 *  so an optimistic merge onto the full config view stays type-safe. */
type LivePatch = Pick<DaemonConfigPatch, 'model' | 'effort' | 'reflect' | 'allowInPlace'>;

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
  if (Object.keys(caps).length) p.capabilities = caps;
  return p;
}

/**
 * Daemon Settings — read + edit the Lucid daemon's config from the phone over the room
 * socket. Model/effort/reflect/in-place apply live; briefing/weekly schedule, delivery,
 * capabilities, machine name and timezone are wired at boot, so saving them relaunches
 * the daemon ("Save & restart Lucid"). Secrets never leave the Mac. Mounted outside
 * LucidProvider, so it reuses the provider's live socket via `getSharedRoomClient()`.
 */
export default function LucidDaemonScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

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
              <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>Reading the daemon’s settings…</Text>
            </HStack>
          </Section>
        ) : null}

        {error && !config ? (
          <Section
            footer={
              <Text>
                Make sure the Lucid daemon is running on your computer and signed in to the same
                account.
              </Text>
            }>
            <Text modifiers={[foregroundStyle('#FF3B30')]}>{error}</Text>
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
            <Section
              title="Model"
              footer={
                <Text>
                  Applies to Lucid’s next reply — no restart. Effort trades speed for depth of
                  reasoning.
                </Text>
              }>
              <HStack>
                <Text>Model</Text>
                <Spacer />
                <Picker
                  selection={config.model}
                  onSelectionChange={(v) => commitLive({ model: String(v) })}
                  modifiers={[pickerStyle('menu')]}>
                  {Array.from(new Set([...MODEL_OPTIONS, config.model])).map((m) => (
                    <Text key={m} modifiers={[tag(m)]}>
                      {m}
                    </Text>
                  ))}
                </Picker>
              </HStack>
              <HStack>
                <Text>Effort</Text>
                <Spacer />
                <Picker
                  selection={config.effort ?? 'high'}
                  onSelectionChange={(v) =>
                    commitLive({ effort: String(v) as (typeof EFFORT_LEVELS)[number] })
                  }
                  modifiers={[pickerStyle('menu')]}>
                  {EFFORT_LEVELS.map((e) => (
                    <Text key={e} modifiers={[tag(e)]}>
                      {e}
                    </Text>
                  ))}
                </Picker>
              </HStack>
            </Section>

            <Section
              footer={
                <Text>
                  Reflect lets Lucid update its long-term memory after each briefing. In-place lets
                  a coding turn run in your live checkout instead of a worktree. Both apply live.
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
                  Changing these restarts Lucid.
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
                <Text>Memory</Text>
                <Spacer />
                <Toggle
                  isOn={draft.memory}
                  onIsOnChange={(v) => patchDraft({ memory: v })}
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

function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <HStack>
      <Text>{label}</Text>
      <Spacer />
      <Text modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 15 })]}>{value}</Text>
    </HStack>
  );
}
