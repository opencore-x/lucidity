import * as React from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import type { WorkerStatus, FleetWorker } from '@lucidity/shared';
import { useFleet, type FleetState, type WorkerLane } from '@/hooks/useFleet';

/**
 * The conductor's phone surface (multi-worktree fan-out). Self-contained and RN-native (not the
 * @expo/ui SwiftUI layer), mounted as a sibling overlay of the Code screen. Drives {@link useFleet}:
 * type a goal → Plan → review the Fan-out card → Fan out → watch the Fleet board. Deliberately a
 * first surface — reorder/edit and the ChatSurface drill-down come next.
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
  queued: 'Queued',
  working: 'Working',
  review: 'Review',
  merged: 'Merged',
  blocked: 'Blocked',
  failed: 'Failed',
};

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
    warn: dark ? '#7c2d12' : '#fff7ed',
    warnText: dark ? '#fdba74' : '#9a3412',
    primaryText: '#ffffff',
  };
}

function Chip({ label, c }: { label: string; c: ReturnType<typeof palette> }) {
  return (
    <View
      style={{
        backgroundColor: c.chip,
        borderRadius: 6,
        paddingHorizontal: 7,
        paddingVertical: 3,
        marginRight: 6,
        marginTop: 4,
      }}
    >
      <Text style={{ color: c.dim, fontSize: 11, fontFamily: 'Menlo' }}>{label}</Text>
    </View>
  );
}

function WorkerPlanRow({ w, c }: { w: FleetWorker; c: ReturnType<typeof palette> }) {
  return (
    <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: c.chip,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 8,
          }}
        >
          <Text style={{ color: c.dim, fontSize: 11, fontWeight: '700' }}>{w.mergeOrder}</Text>
        </View>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flex: 1 }}>{w.title}</Text>
      </View>
      <Text style={{ color: c.dim, fontSize: 13, marginTop: 4 }} numberOfLines={3}>
        {w.brief}
      </Text>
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

function WorkerLaneRow({ lane, c }: { lane: WorkerLane; c: ReturnType<typeof palette> }) {
  const stat = lane.diffStat;
  return (
    <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: STATUS_COLOR[lane.status],
            marginRight: 8,
          }}
        />
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flex: 1 }} numberOfLines={1}>
          {lane.title}
        </Text>
        <Text style={{ color: STATUS_COLOR[lane.status], fontSize: 12, fontWeight: '600' }}>
          {STATUS_LABEL[lane.status]}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
        <Text style={{ color: c.dim, fontSize: 12, flex: 1 }} numberOfLines={1}>
          {lane.detail ?? ' '}
        </Text>
        {stat ? (
          <Text style={{ fontSize: 12, fontFamily: 'Menlo' }}>
            <Text style={{ color: '#22c55e' }}>+{stat.added}</Text>
            <Text style={{ color: c.dim }}> </Text>
            <Text style={{ color: '#ef4444' }}>−{stat.removed}</Text>
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function PrimaryButton({
  label,
  onPress,
  c,
  disabled,
  tone = 'accent',
}: {
  label: string;
  onPress: () => void;
  c: ReturnType<typeof palette>;
  disabled?: boolean;
  tone?: 'accent' | 'plain';
}) {
  const bg = tone === 'accent' ? c.accent : c.chip;
  const fg = tone === 'accent' ? c.primaryText : c.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={{
        flex: 1,
        backgroundColor: bg,
        opacity: disabled ? 0.5 : 1,
        paddingVertical: 13,
        borderRadius: 12,
        alignItems: 'center',
      }}
    >
      <Text style={{ color: fg, fontWeight: '600', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

export function ConductorPanel({
  visible,
  repoId,
  dark,
  onClose,
}: {
  visible: boolean;
  repoId: string | null;
  dark: boolean;
  onClose: () => void;
}) {
  const c = palette(dark);
  const { state, plan, run, reset } = useFleet();
  const [goal, setGoal] = React.useState('');

  const doPlan = () => {
    if (!repoId || !goal.trim()) return;
    plan(repoId, goal.trim());
  };
  const doRun = () => {
    if (!repoId || !state.plan) return;
    run(repoId, state.goal, state.plan);
  };
  const startOver = () => {
    reset();
    setGoal('');
  };

  const showComposer = state.phase === 'idle' || state.phase === 'planning' || (state.phase === 'error' && !state.plan);
  const showPlan = state.phase === 'planned';
  const showBoard = state.phase === 'running' || state.phase === 'done';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.backdrop, justifyContent: 'flex-end' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View
          style={{
            backgroundColor: c.sheet,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingHorizontal: 18,
            paddingTop: 14,
            paddingBottom: 28,
            maxHeight: '86%',
          }}
        >
          {/* Header */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>Conductor</Text>
              <Text style={{ color: c.dim, fontSize: 13 }}>
                {repoId ?? 'no repo'}
                {state.phase !== 'idle' ? ` · ${state.phase}` : ''}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={{ color: c.dim, fontSize: 22, fontWeight: '400' }}>✕</Text>
            </Pressable>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            {state.error ? (
              <View style={{ backgroundColor: c.warn, borderRadius: 10, padding: 10, marginBottom: 10 }}>
                <Text style={{ color: c.warnText, fontSize: 13 }}>{state.error}</Text>
              </View>
            ) : null}

            {showComposer ? (
              <>
                <TextInput
                  value={goal}
                  onChangeText={setGoal}
                  editable={state.phase !== 'planning'}
                  placeholder="Describe a goal to fan out across workers…"
                  placeholderTextColor={c.dim}
                  multiline
                  style={{
                    backgroundColor: c.card,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: c.border,
                    color: c.text,
                    fontSize: 15,
                    padding: 12,
                    minHeight: 90,
                    textAlignVertical: 'top',
                  }}
                />
                {state.phase === 'planning' ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
                    <ActivityIndicator color={c.accent} />
                    <Text style={{ color: c.dim, fontSize: 13, marginLeft: 8, flex: 1 }} numberOfLines={2}>
                      {state.narration ? state.narration.slice(-120) : 'Planning the fan-out…'}
                    </Text>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', marginTop: 12 }}>
                    <PrimaryButton label="Plan fan-out" onPress={doPlan} c={c} disabled={!repoId || !goal.trim()} />
                  </View>
                )}
              </>
            ) : null}

            {showPlan && state.plan ? (
              <>
                <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', marginBottom: 2 }}>
                  {state.plan.workers.length} workers
                </Text>
                {state.plan.overlaps && state.plan.overlaps.length > 0 ? (
                  <View style={{ backgroundColor: c.warn, borderRadius: 10, padding: 10, marginTop: 8 }}>
                    <Text style={{ color: c.warnText, fontSize: 12 }}>
                      ⚠ {state.plan.overlaps.length} overlapping{' '}
                      {state.plan.overlaps.length === 1 ? 'pair' : 'pairs'} — merged in order, not in parallel.
                    </Text>
                  </View>
                ) : null}
                {state.plan.workers.map((w) => (
                  <WorkerPlanRow key={w.workerId} w={w} c={c} />
                ))}
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                  <PrimaryButton label="Start over" onPress={startOver} c={c} tone="plain" />
                  <PrimaryButton label={`Fan out ${state.plan.workers.length}`} onPress={doRun} c={c} />
                </View>
              </>
            ) : null}

            {showBoard ? (
              <>
                {Object.values(state.workers).map((lane) => (
                  <WorkerLaneRow key={lane.workerId} lane={lane} c={c} />
                ))}
                {state.conflicts.map((cf) => (
                  <View
                    key={cf.workerId}
                    style={{ backgroundColor: c.warn, borderRadius: 10, padding: 10, marginTop: 10 }}
                  >
                    <Text style={{ color: c.warnText, fontSize: 12 }}>{cf.message}</Text>
                  </View>
                ))}
                {state.result ? (
                  <View style={{ marginTop: 14 }}>
                    <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>
                      {state.result.merged} of {state.result.total} merged onto {state.result.branch}
                    </Text>
                    <View style={{ flexDirection: 'row', marginTop: 12 }}>
                      <PrimaryButton label="Done" onPress={startOver} c={c} tone="plain" />
                    </View>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
                    <ActivityIndicator color={c.accent} />
                    <Text style={{ color: c.dim, fontSize: 13, marginLeft: 8 }}>Running the fleet…</Text>
                  </View>
                )}
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
