import * as React from 'react';
import {
  Alert,
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, Button as UIButton } from '@expo/ui/swift-ui';
import { buttonStyle, frame, disabled as disabledMod } from '@/lib/ui/modifiers';
import { uuidv7 } from 'uuidv7';
import type { WorkerStatus, FleetPlan, FleetWorker } from '@lucidity/shared';
import { useFleet, type WorkerLane } from '@/hooks/useFleet';
import { useFleetAttentionStore } from '@/stores/fleetAttentionStore';

/**
 * The conductor's phone surface. Self-contained RN overlay (not the @expo/ui SwiftUI layer),
 * mounted as a sibling of the Code screen. Flow: type a goal (or several tasks) → Plan → EDIT the
 * workers → choose "Fan out & chat" (design each worker in its own conversation, then Merge) or
 * "Fan out & run" (auto-code + integrate). Drilling into a worker opens its transcript + diff, and
 * in the chat flow a composer to steer it.
 */

const STATUS_COLOR: Record<WorkerStatus, string> = {
  queued: '#9ca3af',
  working: '#0a84ff',
  review: '#f59e0b',
  merged: '#22c55e',
  blocked: '#ef4444',
  failed: '#ef4444',
};
const STATUS_LABEL: Record<WorkerStatus, string> = {
  queued: 'Ready',
  working: 'Working',
  review: 'Review',
  merged: 'Merged',
  blocked: 'Blocked',
  failed: 'Failed',
};

/** The board groups worker lanes under these status headers, active first, done last. */
const STATUS_GROUPS: { key: string; label: string; statuses: WorkerStatus[] }[] = [
  { key: 'working', label: 'WORKING', statuses: ['working'] },
  { key: 'review', label: 'REVIEW', statuses: ['review'] },
  { key: 'ready', label: 'READY', statuses: ['queued'] },
  { key: 'blocked', label: 'NEEDS YOU', statuses: ['blocked', 'failed'] },
  { key: 'done', label: 'DELIVERED', statuses: ['merged'] },
];

function palette(dark: boolean) {
  return {
    backdrop: 'rgba(0,0,0,0.45)',
    sheet: dark ? '#0b0b0c' : '#ffffff',
    card: dark ? '#161618' : '#f7f7f8',
    border: dark ? '#2a2a2e' : '#e5e7eb',
    text: dark ? '#f5f5f5' : '#111114',
    dim: dark ? '#9ca3af' : '#6b7280',
    chip: dark ? '#1f2430' : '#eef0f3',
    accent: '#0a84ff',
    warn: dark ? '#3a1f10' : '#fff7ed',
    warnText: dark ? '#fdba74' : '#9a3412',
    primaryText: '#ffffff',
    scheme: (dark ? 'dark' : 'light') as 'light' | 'dark',
  };
}
type Pal = ReturnType<typeof palette>;

function PrimaryButton({
  label,
  onPress,
  c,
  disabled,
  tone = 'accent',
  flex = 1,
}: {
  label: string;
  onPress: () => void;
  c: Pal;
  disabled?: boolean;
  tone?: 'accent' | 'plain';
  flex?: number;
}) {
  // Native liquid-glass button (matches the app): prominent glass for the primary CTA, regular
  // glass for secondary. Each in its own content-hugging Host, stretched to fill its row slot.
  return (
    <Host matchContents colorScheme={c.scheme} style={{ flex }}>
      <UIButton
        label={label}
        onPress={onPress}
        modifiers={[
          buttonStyle(tone === 'accent' ? 'glassProminent' : 'glass'),
          frame({ maxWidth: Infinity }),
          ...(disabled ? [disabledMod(true)] : []),
        ]}
      />
    </Host>
  );
}

function Chip({ label, c }: { label: string; c: Pal }) {
  return (
    <View style={{ backgroundColor: c.chip, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, marginRight: 6, marginTop: 4 }}>
      <Text style={{ color: c.dim, fontSize: 11, fontFamily: 'Menlo' }}>{label}</Text>
    </View>
  );
}

/** One editable worker row in the plan (title + brief). */
function EditableWorkerRow({
  w,
  index,
  c,
  onChange,
  onRemove,
}: {
  w: FleetWorker;
  index: number;
  c: Pal;
  onChange: (patch: Partial<FleetWorker>) => void;
  onRemove: () => void;
}) {
  return (
    <View style={{ backgroundColor: c.card, borderRadius: 12, padding: 12, marginTop: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 8 }}>
          <Text style={{ color: c.dim, fontSize: 11, fontWeight: '700' }}>{index + 1}</Text>
        </View>
        <TextInput
          value={w.title}
          onChangeText={(title) => onChange({ title })}
          placeholder="Task title"
          placeholderTextColor={c.dim}
          style={{ flex: 1, color: c.text, fontSize: 15, fontWeight: '600', paddingVertical: 2 }}
        />
        <Pressable onPress={onRemove} hitSlop={8}>
          <Text style={{ color: c.dim, fontSize: 18 }}>×</Text>
        </Pressable>
      </View>
      <TextInput
        value={w.brief}
        onChangeText={(brief) => onChange({ brief })}
        placeholder="What should this worker do?"
        placeholderTextColor={c.dim}
        multiline
        style={{ color: c.text, fontSize: 13, backgroundColor: c.sheet, borderRadius: 8, padding: 8, minHeight: 54, textAlignVertical: 'top' }}
      />
      {w.ownedPaths.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {w.ownedPaths.map((p) => (
            <Chip key={p} label={p} c={c} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** One worker lane on the fleet board — a rounded glass card (tappable → drill-down). Under a
 *  status group its per-row status label is dropped (the group header already says it). */
function WorkerLaneRow({
  lane,
  c,
  onPress,
  grouped,
}: {
  lane: WorkerLane;
  c: Pal;
  onPress: () => void;
  grouped?: boolean;
}) {
  const stat = lane.diffStat;
  return (
    <Pressable
      onPress={onPress}
      style={{ backgroundColor: c.card, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginTop: 6 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: STATUS_COLOR[lane.status], marginRight: 8 }} />
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flex: 1 }} numberOfLines={1}>
          {lane.title}
        </Text>
        {lane.sending ? <ActivityIndicator size="small" color={c.accent} style={{ marginRight: 6 }} /> : null}
        {grouped ? null : (
          <Text style={{ color: STATUS_COLOR[lane.status], fontSize: 12, fontWeight: '600' }}>{STATUS_LABEL[lane.status]}</Text>
        )}
        <Text style={{ color: c.dim, fontSize: 16, marginLeft: 6 }}>›</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
        <Text style={{ color: c.dim, fontSize: 12, flex: 1 }} numberOfLines={2}>
          {lane.detail ??
            (lane.status === 'queued'
              ? 'Waiting — tap to brief'
              : lane.status === 'review' && !lane.diff && !lane.diffStat
                ? 'Scoped only — open it and send “go ahead” to make the changes'
                : ' ')}
        </Text>
        {stat ? (
          <Text style={{ fontSize: 12, fontFamily: 'Menlo' }}>
            <Text style={{ color: '#22c55e' }}>+{stat.added}</Text>
            <Text style={{ color: c.dim }}> </Text>
            <Text style={{ color: '#ef4444' }}>−{stat.removed}</Text>
          </Text>
        ) : null}
        {lane.prUrl ? (
          <Pressable onPress={() => Linking.openURL(lane.prUrl!)} hitSlop={8} style={{ marginLeft: 10 }}>
            <Text style={{ color: c.accent, fontSize: 12, fontWeight: '600' }}>Open PR ↗</Text>
          </Pressable>
        ) : lane.prError ? (
          <Text style={{ color: c.dim, fontSize: 11, marginLeft: 10 }}>PR failed</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Colored unified-diff view, capped for perf. */
function DiffView({ diff, c }: { diff: string; c: Pal }) {
  const all = diff.split('\n');
  const cap = 500;
  const lines = all.slice(0, cap);
  return (
    <ScrollView horizontal style={{ backgroundColor: c.card, borderRadius: 8, marginTop: 8 }}>
      <View style={{ padding: 8 }}>
        <Text style={{ fontFamily: 'Menlo', fontSize: 11, lineHeight: 15 }}>
          {lines.map((line, i) => {
            const color =
              line.startsWith('+') && !line.startsWith('+++')
                ? '#22c55e'
                : line.startsWith('-') && !line.startsWith('---')
                  ? '#ef4444'
                  : line.startsWith('@@')
                    ? c.accent
                    : c.dim;
            return (
              <Text key={i} style={{ color }}>
                {(line || ' ') + '\n'}
              </Text>
            );
          })}
          {all.length > cap ? <Text style={{ color: c.dim }}>{`… ${all.length - cap} more lines`}</Text> : null}
        </Text>
      </View>
    </ScrollView>
  );
}

/** The drill-down: one worker's transcript + diff, and (chat flow) a composer to steer it. */
function WorkerDetail({
  lane,
  c,
  canChat,
  onBack,
  onSend,
  onStart,
  onStop,
}: {
  lane: WorkerLane;
  c: Pal;
  canChat: boolean;
  onBack: () => void;
  onSend: (prompt: string) => void;
  onStart: () => void;
  onStop: () => void;
}) {
  const [input, setInput] = React.useState('');
  const send = () => {
    if (!input.trim() || lane.sending) return;
    onSend(input.trim());
    setInput('');
  };
  return (
    <View style={{ maxHeight: '100%' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Pressable onPress={onBack} hitSlop={8} style={{ marginRight: 10 }}>
          <Text style={{ color: c.accent, fontSize: 16 }}>‹ Fleet</Text>
        </Pressable>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700', flex: 1 }} numberOfLines={1}>
          {lane.title}
        </Text>
        {lane.prUrl ? (
          <Pressable onPress={() => Linking.openURL(lane.prUrl!)} hitSlop={8} style={{ marginRight: 10 }}>
            <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600' }}>Open PR ↗</Text>
          </Pressable>
        ) : null}
        {lane.sending ? (
          <Pressable onPress={onStop} hitSlop={8} style={{ marginRight: 10 }}>
            <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>Stop</Text>
          </Pressable>
        ) : null}
        <View style={{ backgroundColor: c.chip, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 3, flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: STATUS_COLOR[lane.status], marginRight: 5 }} />
          <Text style={{ color: STATUS_COLOR[lane.status], fontSize: 11, fontWeight: '700' }}>{STATUS_LABEL[lane.status]}</Text>
        </View>
      </View>
      <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: c.dim, fontSize: 13, fontStyle: 'italic', marginBottom: 8 }}>{lane.brief}</Text>
        {lane.transcript ? (
          <View style={{ backgroundColor: c.card, borderRadius: 12, padding: 12 }}>
            <Text style={{ color: c.text, fontSize: 13, lineHeight: 19 }}>{lane.transcript.trim()}</Text>
          </View>
        ) : canChat ? (
          <Pressable
            onPress={onStart}
            disabled={lane.sending}
            style={{ backgroundColor: c.accent, opacity: lane.sending ? 0.5 : 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginVertical: 8 }}
          >
            <Text style={{ color: '#fff', fontWeight: '600' }}>▶ Start this worker on its brief</Text>
          </Pressable>
        ) : (
          <Text style={{ color: c.dim, fontSize: 13 }}>No conversation yet.</Text>
        )}
        {lane.detail ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
            <ActivityIndicator size="small" color={c.accent} />
            <Text style={{ color: c.dim, fontSize: 12, marginLeft: 6 }}>{lane.detail}</Text>
          </View>
        ) : null}
        {lane.diff ? <DiffView diff={lane.diff} c={c} /> : null}
      </ScrollView>
      {/* Steer/refine ANY worker by drilling in and talking to it (its follow-up runs in its own
          worktree). Available regardless of flow — this is how you refine a worker's work. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 10, gap: 8 }}>
        <TextInput
          value={input}
          onChangeText={setInput}
          editable={!lane.sending}
          placeholder="Tell this worker what to do next…"
          placeholderTextColor={c.dim}
          multiline
          style={{ flex: 1, backgroundColor: c.card, borderRadius: 12, borderWidth: 1, borderColor: c.border, color: c.text, fontSize: 14, padding: 10, maxHeight: 100 }}
        />
        <Pressable
          onPress={send}
          disabled={!input.trim() || lane.sending}
          style={{ backgroundColor: c.accent, opacity: !input.trim() || lane.sending ? 0.5 : 1, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 16 }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ConductorPanel({
  visible,
  repoId,
  dark,
  initialGoal,
  onClose,
  fleet,
  openToWorker,
}: {
  visible: boolean;
  repoId: string | null;
  dark: boolean;
  /** Seed the goal from the composer text when the sheet opens fresh. */
  initialGoal?: string;
  onClose: () => void;
  /** The fleet state, lifted to the Code tab so its composer can spawn workers and its strip can
   *  read the same lanes this sheet drills into. */
  fleet: ReturnType<typeof useFleet>;
  /** When set, drill straight into this worker's page on open (a composer spawn lands here). */
  openToWorker?: string | null;
}) {
  const c = palette(dark);
  const insets = useSafeAreaInsets();
  const { state, plan, run, setup, spawn, sendToWorker, briefWorker, briefAll, stopWorker, stopFleet, integrate, reset } =
    fleet;
  const [spawnText, setSpawnText] = React.useState('');
  const addTask = () => {
    if (repoId && spawnText.trim()) {
      spawn(repoId, spawnText.trim());
      setSpawnText('');
    }
  };

  // Cross-tab pull-back (#344): mirror what the fleet needs while you're NOT looking at it into a
  // global store, so the tab-bar accessory + the Code tab can pull you back. Cleared the instant
  // the sheet is visible (you're caught up). The Code tab keeps this component mounted across tab
  // switches, so this keeps tracking even when you've wandered off.
  React.useEffect(() => {
    const store = useFleetAttentionStore.getState();
    if (visible) {
      store.clear();
      return;
    }
    const lanes = Object.values(state.workers);
    store.set({
      review: lanes.filter((w) => w.status === 'review').length,
      blocked: lanes.filter((w) => w.status === 'blocked' || w.status === 'failed').length,
      done: state.phase === 'done',
    });
  }, [visible, state.workers, state.phase]);

  // Mirror the worker lanes ALWAYS (even while the sheet is open), so the Code chat can render an
  // inline workers strip — the dashboard, folded into the chat. Empty once the fleet is reset.
  React.useEffect(() => {
    useFleetAttentionStore
      .getState()
      .setLanes(
        Object.values(state.workers).map((w) => ({
          workerId: w.workerId,
          title: w.title,
          status: w.status,
        })),
      );
  }, [state.workers]);

  const [goal, setGoal] = React.useState('');
  const [draft, setDraft] = React.useState<FleetPlan | null>(null);
  const [selected, setSelected] = React.useState<string | null>(null);
  // A composer spawn asks us to drill straight into the new worker's page (Q3). Fires on each new
  // spawn (openToWorker is a fresh workerId each time), never fighting a manual back-out.
  React.useEffect(() => {
    if (openToWorker) setSelected(openToWorker);
  }, [openToWorker]);

  // On open, seed the goal from what you already typed in the composer (fresh sheet only).
  React.useEffect(() => {
    if (visible && initialGoal && state.phase === 'idle') setGoal(initialGoal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Seed the editable draft when a plan first lands.
  React.useEffect(() => {
    if (state.phase === 'planned' && state.plan) setDraft(state.plan);
  }, [state.phase, state.plan]);

  const startOver = () => {
    reset();
    setGoal('');
    setDraft(null);
    setSelected(null);
  };

  // Deliver each worker as its own PR, but warn about workers that only scoped (design-first, no
  // go-ahead) — they have no commit, so they can't open a PR.
  const confirmMerge = () => {
    if (!repoId || !state.plan) return;
    const plan = state.plan;
    const doDeliver = () => integrate(repoId, state.goal, plan);
    const scoped = Object.values(state.workers).filter((w) => !w.diff && !w.diffStat);
    if (scoped.length === 0) return doDeliver();
    Alert.alert(
      'Deliver as pull requests?',
      `${scoped.length} of ${Object.keys(state.workers).length} worker${scoped.length === 1 ? '' : 's'} ${
        scoped.length === 1 ? 'has' : 'have'
      } no changes yet — only scoped. Open ${scoped.length === 1 ? 'it' : 'them'} and send “go ahead” to code, or deliver anyway (no PR opens for those).`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Deliver anyway', style: 'destructive', onPress: doDeliver },
      ],
    );
  };

  const editWorker = (workerId: string, patch: Partial<FleetWorker>) =>
    setDraft((d) =>
      d ? { ...d, workers: d.workers.map((w) => (w.workerId === workerId ? { ...w, ...patch } : w)) } : d,
    );
  const removeWorker = (workerId: string) =>
    setDraft((d) => (d ? { ...d, workers: d.workers.filter((w) => w.workerId !== workerId) } : d));
  const addWorker = () =>
    setDraft((d) => {
      const base: FleetPlan = d ?? { goal: goal.trim() || 'Fleet', workers: [] };
      const mergeOrder = base.workers.length + 1;
      return {
        ...base,
        workers: [
          ...base.workers,
          { workerId: uuidv7(), title: '', brief: '', ownedPaths: [], mergeOrder },
        ],
      };
    });
  const buildManually = () => {
    setDraft({ goal: goal.trim() || 'Fleet', workers: [] });
    addWorker();
  };
  const normalized = (d: FleetPlan): FleetPlan => ({
    ...d,
    goal: goal.trim() || d.goal,
    workers: d.workers
      .filter((w) => w.title.trim() || w.brief.trim())
      .map((w, i) => ({ ...w, title: w.title.trim() || `Task ${i + 1}`, brief: w.brief.trim() || w.title.trim(), mergeOrder: i + 1 })),
  });

  // Everything before the fleet runs: compose until there's a draft (from Plan OR Build manually,
  // which leaves phase 'idle'), then edit that draft. Keyed off `draft`, not just phase, so both
  // the Plan flow (reaches phase 'planned') and Build-manually (stays 'idle') show the plan.
  const preRun =
    state.phase === 'idle' ||
    state.phase === 'planning' ||
    state.phase === 'planned' ||
    state.phase === 'error';
  const showComposer = !draft && preRun;
  const showPlan = !!draft && preRun;
  const showBoard = state.phase === 'ready' || state.phase === 'running' || state.phase === 'done';
  const selectedLane = selected ? state.workers[selected] : undefined;
  const canFanOut = !!draft && draft.workers.some((w) => w.title.trim() || w.brief.trim());

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, backgroundColor: c.sheet }}
      >
        <View
          style={{
            flex: 1,
            paddingHorizontal: 18,
            paddingTop: insets.top + 6,
            paddingBottom: insets.bottom + 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>Fleet</Text>
              <Text style={{ color: c.dim, fontSize: 13 }}>
                {repoId ?? 'no repo'}
                {state.phase !== 'idle' ? ` · ${state.phase}` : ''}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={{ color: c.dim, fontSize: 22 }}>✕</Text>
            </Pressable>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
            {state.error ? (
              <View style={{ backgroundColor: c.warn, borderRadius: 10, padding: 10, marginBottom: 10 }}>
                <Text style={{ color: c.warnText, fontSize: 13 }}>{state.error}</Text>
              </View>
            ) : null}

            {showComposer ? (
              <>
                <Text style={{ color: c.text, fontSize: 20, fontWeight: '700', marginTop: 6 }}>
                  Fan out a goal
                </Text>
                <Text style={{ color: c.dim, fontSize: 13, marginTop: 4, marginBottom: 14, lineHeight: 18 }}>
                  Describe something bigger and Lucid splits it into parallel workers — each on its
                  own branch, each opening its own PR. Or just type a single task in the chat to spin
                  up one worker.
                </Text>
                <TextInput
                  value={goal}
                  onChangeText={setGoal}
                  editable={state.phase !== 'planning'}
                  placeholder="e.g. Add dark mode, a settings screen, and tests for the API…"
                  placeholderTextColor={c.dim}
                  multiline
                  style={{ backgroundColor: c.card, borderRadius: 14, color: c.text, fontSize: 16, padding: 14, minHeight: 120, textAlignVertical: 'top' }}
                />
                {state.phase === 'planning' ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14, backgroundColor: c.card, borderRadius: 12, padding: 12 }}>
                    <ActivityIndicator color={c.accent} />
                    <Text style={{ color: c.dim, fontSize: 13, marginLeft: 10, flex: 1 }} numberOfLines={3}>
                      {state.narration ? state.narration.slice(-160) : 'Lucid is reading the repo and planning the fan-out…'}
                    </Text>
                  </View>
                ) : (
                  <View style={{ marginTop: 16, gap: 6 }}>
                    <PrimaryButton label="Plan fan-out" onPress={() => repoId && plan(repoId, goal.trim())} c={c} disabled={!repoId || !goal.trim()} />
                    <Text style={{ color: c.dim, fontSize: 12, paddingHorizontal: 2 }}>
                      Lucid reads the repo and splits your goal into workers you can edit before they run.
                    </Text>
                    <View style={{ height: 6 }} />
                    <PrimaryButton label="Set up workers myself" onPress={buildManually} c={c} tone="plain" />
                    <Text style={{ color: c.dim, fontSize: 12, paddingHorizontal: 2 }}>
                      Write each worker's task by hand instead.
                    </Text>
                  </View>
                )}
              </>
            ) : null}

            {showPlan && draft ? (
              <>
                <Text style={{ color: c.text, fontSize: 20, fontWeight: '700', marginTop: 6, marginBottom: 2 }}>
                  Your workers
                </Text>
                <Text style={{ color: c.dim, fontSize: 13, marginBottom: 12, lineHeight: 18 }}>
                  Edit each one, add or remove workers, then fan out — each runs on its own branch
                  and opens its own PR.
                </Text>
                {draft.workers.map((w, i) => (
                  <EditableWorkerRow
                    key={w.workerId}
                    w={w}
                    index={i}
                    c={c}
                    onChange={(patch) => editWorker(w.workerId, patch)}
                    onRemove={() => removeWorker(w.workerId)}
                  />
                ))}
                <Pressable
                  onPress={addWorker}
                  style={{ borderWidth: 1, borderColor: c.border, borderStyle: 'dashed', borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 10 }}
                >
                  <Text style={{ color: c.accent, fontSize: 14, fontWeight: '600' }}>+ Add a worker</Text>
                </Pressable>
                <View style={{ gap: 8, marginTop: 18 }}>
                  <PrimaryButton label="Fan out & run" onPress={() => repoId && draft && run(repoId, goal.trim() || draft.goal, normalized(draft))} c={c} disabled={!canFanOut} />
                  <PrimaryButton label="Fan out & chat first" onPress={() => repoId && draft && setup(repoId, goal.trim() || draft.goal, normalized(draft))} c={c} tone="plain" disabled={!canFanOut} />
                  <Pressable onPress={startOver} style={{ alignItems: 'center', paddingVertical: 6 }}>
                    <Text style={{ color: c.dim, fontSize: 13, fontWeight: '600' }}>Start over</Text>
                  </Pressable>
                </View>
              </>
            ) : null}

            {showBoard && selectedLane ? (
              <WorkerDetail
                lane={selectedLane}
                c={c}
                canChat={state.flow === 'chat' && state.phase !== 'done'}
                onBack={() => setSelected(null)}
                onSend={(prompt) => repoId && sendToWorker(repoId, selectedLane.workerId, prompt)}
                onStart={() => repoId && briefWorker(repoId, selectedLane.workerId)}
                onStop={() => stopWorker(selectedLane.workerId)}
              />
            ) : showBoard ? (
              <>
                {state.flow === 'chat' && Object.values(state.workers).some((w) => w.status === 'queued') ? (
                  <Text style={{ color: c.dim, fontSize: 13, marginBottom: 6 }}>
                    Each worker waits for you. Tap one to brief it in its own branch — or start them all below — then Deliver them as PRs when they're done.
                  </Text>
                ) : null}
                {STATUS_GROUPS.map((g) => {
                  const lanes = Object.values(state.workers).filter((w) => g.statuses.includes(w.status));
                  if (lanes.length === 0) return null;
                  return (
                    <View key={g.key} style={{ marginTop: 12 }}>
                      <Text style={{ color: c.dim, fontSize: 11, fontWeight: '700', letterSpacing: 0.6 }}>
                        {g.label} · {lanes.length}
                      </Text>
                      {lanes.map((lane) => (
                        <WorkerLaneRow key={lane.workerId} lane={lane} c={c} grouped onPress={() => setSelected(lane.workerId)} />
                      ))}
                    </View>
                  );
                })}
                {Object.keys(state.workers).length === 0 ? (
                  <Text style={{ color: c.dim, fontSize: 13, marginTop: 20, textAlign: 'center' }}>
                    No workers yet — describe a task below to spin one up.
                  </Text>
                ) : null}
              </>
            ) : null}
          </ScrollView>
          {/* Board bottom bar — pinned like a chat: contextual status, then the composer that
              keeps the fleet growing. Cards scroll above; this stays put. */}
          {showBoard && !selectedLane ? (
            <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingTop: 10 }}>
              {state.result ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
                  <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#22c55e', alignItems: 'center', justifyContent: 'center', marginRight: 8 }}>
                    <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>✓</Text>
                  </View>
                  <Text style={{ color: c.text, fontSize: 13, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                    {state.result.delivered} of {state.result.total} delivered · each has its own PR
                  </Text>
                  <Pressable onPress={startOver} hitSlop={8}>
                    <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600' }}>Done</Text>
                  </Pressable>
                </View>
              ) : state.flow === 'chat' ? (
                <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
                  {Object.values(state.workers).some((w) => w.status === 'queued') ? (
                    <PrimaryButton label="▶ Start all" onPress={() => repoId && briefAll(repoId)} c={c} />
                  ) : null}
                  <PrimaryButton label="Deliver as PRs" onPress={confirmMerge} c={c} />
                </View>
              ) : state.phase === 'running' ? (
                <View style={{ alignItems: 'center', marginBottom: 8 }}>
                  <Pressable onPress={stopFleet} hitSlop={8}>
                    <Text style={{ color: c.dim, fontSize: 12, fontWeight: '600' }}>■ Stop the fleet</Text>
                  </Pressable>
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TextInput
                  value={spawnText}
                  onChangeText={setSpawnText}
                  placeholder="Describe another task — spins up a worker…"
                  placeholderTextColor={c.dim}
                  style={{ flex: 1, backgroundColor: c.card, borderRadius: 12, color: c.text, fontSize: 15, paddingHorizontal: 14, paddingVertical: 11 }}
                  onSubmitEditing={addTask}
                  returnKeyType="send"
                />
                <Pressable
                  onPress={addTask}
                  hitSlop={8}
                  disabled={!spawnText.trim()}
                  style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: spawnText.trim() ? c.accent : c.chip, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Text style={{ color: spawnText.trim() ? '#fff' : c.dim, fontSize: 20, fontWeight: '700' }}>↑</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
