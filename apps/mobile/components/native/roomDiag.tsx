import { perf, perfLines } from '@/lib/perfMeter';
import * as React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import {
  roomWsUrl,
  type RoomSnapshot,
  type RoomDiagEvent,
  type RoomStatus,
  type RoomDiagKind,
  type TurnRecord,
} from '@/lib/roomClient';
import type { TurnState } from '@/lib/flightRecorder';
import { codeConnectionDetails, type CodeConnectionInput } from '@lucidity/shared';

/**
 * Everything the room diagnostics panel *reads*, in a module with no platform twin.
 *
 * `RoomDiagnostics.android.tsx` cannot import `./RoomDiagnostics` — Metro resolves the platform
 * extension first, so that specifier resolves back to the twin and the module recurses until the
 * stack blows. The alternative was a second copy of `healthVerdict` and `buildDump` in the twin,
 * which is exactly the kind of drift this panel exists to prevent: the whole point of it is that
 * it tells the truth about a connection, and two phones must not disagree about the same socket.
 *
 * So the verdicts, the colour tables and the text dump live here, and each platform file keeps
 * only its own rendering. `DiagDot` is shared by both platforms too.
 */

export const MUTED = '#8E8E93';
export const GREEN = '#30D158';
export const AMBER = '#FF9F0A';
export const RED = '#FF453A';
export const GRAY = '#636366';

export const POLL_MS = 500;

export type DiagTab = 'connection' | 'perf' | 'turns' | 'log';

/** The sheet's four tabs, in order, for both platforms' segmented controls. Short labels on
 *  purpose: four segments share about 320pt on a small phone, and "Performance" alone would take a
 *  third of that. The turn count rides on its label because it is the number people open this for. */
export function diagTabs(turnCount: number): { id: DiagTab; label: string }[] {
  return [
    { id: 'connection', label: 'Connection' },
    { id: 'perf', label: 'Perf' },
    { id: 'turns', label: `Turns ${turnCount}` },
    { id: 'log', label: 'Log' },
  ];
}

export function statusColor(s: RoomStatus): string {
  return s === 'open' ? GREEN : s === 'connecting' ? AMBER : s === 'closed' ? RED : GRAY;
}

/** Dot color that tells the WHOLE truth: green only when the socket is open, the Mac is in this
 *  room, AND the last reply actually landed. Open-but-no-daemon (wrong room / daemon offline)
 *  shows amber; so does a healthy socket whose last turn was abandoned — a green dot must never
 *  sit above a "Mac is offline" toast, nor above a reply that silently vanished (#178).
 *
 *  Parked is amber too, and has to be checked before the status: a parked client's socket reads
 *  `closed`, so it would otherwise paint the same RED as "can't reach the relay" — a device that
 *  stood aside on purpose looking exactly like a broken one, directly above a health line calling
 *  it "Parked" in amber (#221). */
export function dotColor(snap: RoomSnapshot | null): string {
  if (!snap) return GRAY;
  if (snap.yielded) return AMBER;
  if (snap.status !== 'open') return statusColor(snap.status);
  if (!snap.daemonConnected) return AMBER;
  if (snap.lastTurnDropped) return AMBER;
  return GREEN;
}

/** The room's actually-dialed URL disagrees with the build's API host → the socket hasn't
 *  re-dialed yet (stale bundle, or pre-relaunch). Both should always be the same host now
 *  that the environment switch is gone. Compared by prefix: the live URL also carries this
 *  install's `&device=` id (#221), which says nothing about which host we're on. */
export function roomMismatch(roomTarget: string, snap: RoomSnapshot | null): boolean {
  return snap != null && !snap.url.startsWith(roomWsUrl(roomTarget));
}

/** The single-line answer to "is it OK right now?" — most opens of this sheet want just this.
 *  Derived from the same signals as {@link dotColor} + `liveStale`, worst condition first. */
export function healthVerdict(
  snap: RoomSnapshot | null,
  now: number,
  mismatch: boolean,
  liveStale: boolean
): { text: string; color: string } {
  if (!snap) return { text: 'No client yet', color: GRAY };
  // Parked, not broken — the socket is down on purpose and no retry count is ticking, so the
  // plain 'Closed' below would read as a fault and send someone hunting the network (#221).
  if (snap.yielded)
    return { text: 'Parked — another device has the room · Use here', color: AMBER };
  if (snap.status !== 'open')
    return {
      text: `${snap.status[0]!.toUpperCase()}${snap.status.slice(1)}${snap.attempt > 0 ? ` · retry #${snap.attempt}` : ''}`,
      color: statusColor(snap.status),
    };
  if (mismatch) return { text: 'Wrong room — reload to re-dial', color: AMBER };
  if (!snap.daemonConnected) return { text: 'Mac offline — not in this room', color: AMBER };
  if (liveStale) return { text: 'Stale — keepalives going unanswered', color: RED };
  if (snap.pongsSeen === 0) return { text: 'Open · server not echoing keepalives', color: AMBER };
  if (snap.lastTurnDropped)
    return { text: 'Last reply dropped — the Mac may have finished it', color: AMBER };
  return {
    text: `Healthy · ${snap.machine ? `${snap.machine} online` : 'Mac online'} · reply ${ago(now, snap.lastInboundAt)}`,
    color: GREEN,
  };
}

export function codeConnectionSummary(input: CodeConnectionInput | undefined, snap: RoomSnapshot | null, now = Date.now()) {
  const evidence = input ?? { identity: 'unknown', relay: 'unknown' };
  const rows = codeConnectionDetails(evidence, now);
  const { identity, relay, presence, presenceFresh, direct } = evidence;
  const relayReady = relay === 'connected' && presenceFresh !== false && !!presence?.daemonConnected;
  const localEvidence = direct?.some(route => route.state !== 'unavailable');
  const color = identity === 'unknown' ? GRAY
    : identity === 'revoked' || snap?.yielded || snap?.lastTurnDropped ? AMBER
    : relayReady ? GREEN
    : relay === 'disconnected' && !localEvidence ? RED : AMBER;
  return { rows, verdict: { text: rows[0]!.value, color } };
}

/** Relay troubleshooting for Code, where a missing room participant says nothing about local access. */
export function codeRelayNote(input: CodeConnectionInput | undefined, snap: RoomSnapshot | null,
  mismatch: boolean, liveStale: boolean) {
  if (input?.identity !== 'current' || !snap) return;
  if (snap.yielded) return 'Relay parked · Use here';
  if (mismatch) return 'Wrong relay room · reload to re-dial';
  if (liveStale) return 'Relay keepalives unanswered';
  if (input.relay === 'reconnecting' && snap.attempt > 0) return `Relay retry #${snap.attempt}`;
  if (input.relay !== 'connected') return;
  if (input.presenceFresh === false || !input.presence) return 'Waiting for current relay presence';
  if (!input.presence.daemonConnected) return 'Computer absent from the relay room';
  if (snap.lastTurnDropped) return 'Last reply dropped · the computer may have finished it';
  if (snap.pongsSeen === 0) return 'Relay has yet to echo a keepalive';
}

// Human labels for the WebSocket close codes this app actually produces or sees.
const CLOSE_LABELS: Record<number, string> = {
  1000: 'normal',
  1001: 'going away',
  1005: 'no status',
  1006: 'abnormal (no close frame)',
  1011: 'server error',
  1012: 'service restart',
  1013: 'try again later',
  4400: 'bad role',
  4401: 'unauthorized',
  4409: 'replaced by newer connection',
  4410: 'another device is connected',
};

export function closeLabel(code: number | null): string {
  if (code == null) return '—';
  return `${code}${CLOSE_LABELS[code] ? ` · ${CLOSE_LABELS[code]}` : ''}`;
}

export const KIND_COLOR: Partial<Record<RoomDiagKind, string>> = {
  open: GREEN,
  pong: GREEN,
  recover: GREEN,
  probe: AMBER,
  connect: AMBER,
  reconnect: AMBER,
  keepalive: GRAY,
  presence: '#0A84FF',
  send: '#0A84FF',
  yield: AMBER,
  close: RED,
  timeout: RED,
  lost: RED,
  error: RED,
  dead: RED,
  retry: AMBER,
  background: GRAY,
  foreground: GREEN,
  suspend: AMBER,
  'stale-send': RED,
  'session-reset': RED,
  'auto-incident': '#BF5AF2',
};

// Per-turn state colours for the ledger section — green = delivered, red = failed/degraded.
export const TURN_STATE_COLOR: Record<TurnState, string> = {
  queued: GRAY,
  sent: '#0A84FF',
  streaming: AMBER,
  done: GREEN,
  recovered: GREEN,
  timeout: RED,
  lost: RED,
  cancelled: MUTED,
  error: RED,
};

/** Compact flag string for a turn: the outbound/degradation tells that survive the daemon join
 *  (stale send, session-reset, retry, pull) plus the seq high-water when frames streamed. */
export function turnFlags(t: TurnRecord): string {
  const flags: string[] = [];
  if (t.transport === 'outbox') flags.push(t.staleSend ? 'stale-send' : 'outbox');
  if (t.frames > 0) flags.push(`seq${t.seq}`);
  if (t.sessionReset) flags.push('reset');
  if (t.retried) flags.push('retry');
  if (t.pulled) flags.push('pull');
  return flags.join(' ');
}

export function ago(now: number, t: number | null): string {
  if (t == null) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s ago`;
  return `${Math.floor(m / 60)}h ${m % 60}m ago`;
}

export function clock(at: number): string {
  // HH:MM:SS.mmm — enough to correlate with the Mac's daemon logs.
  return new Date(at).toISOString().substring(11, 23);
}

export function buildDump(
  apiUrl: string,
  roomTarget: string,
  snap: RoomSnapshot,
  log: readonly RoomDiagEvent[],
  ledger: readonly TurnRecord[]
): string {
  const now = Date.now();
  const lines: string[] = [];
  lines.push(`Lucid room diagnostics @ ${new Date(now).toISOString()}`);
  lines.push(`env: ${apiUrl}`);
  lines.push(
    `room: ${snap.url}${roomMismatch(roomTarget, snap) ? '  ⚠︎ MISMATCH — socket not on the room target' : ''}`
  );
  lines.push(
    `daemon: ${snap.daemonConnected ? 'online' + (snap.machine ? ' · ' + snap.machine : '') : 'offline (not in this room)'}`
  );
  lines.push(
    `status=${snap.status} attempt=${snap.attempt} close=${closeLabel(snap.closeCode)} ` +
      `pending=${snap.pending} lost=${snap.lost} outbox=${snap.outbox}`
  );
  lines.push(
    `lastInbound=${ago(now, snap.lastInboundAt)} lastPong=${ago(now, snap.lastPongAt)} ` +
      `openFor=${snap.lastOpenAt ? Math.round((now - snap.lastOpenAt) / 1000) + 's' : '—'} ` +
      `unansweredKA=${snap.keepalivesSinceProof} pongsSeen=${snap.pongsSeen} ` +
      `maxInboundGap=${Math.round(snap.longestInboundGapMs / 1000)}s`
  );
  lines.push(
    `counters: ${Object.entries(snap.counters)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}`
  );
  lines.push(`performance: ${perfLines(perf.read()).map(([label, value]) => `${label}=${value}`).join('; ')}`);
  // The per-message ledger (#314) — keyed by requestId so it joins to the daemon's turn log.
  lines.push('--- turns (newest last) ---');
  for (const t of ledger) {
    const flags = turnFlags(t);
    lines.push(
      `${clock(t.startedAt)}  ${t.kind.padEnd(8)} ${t.state.padEnd(10)} ${t.requestId}` +
        `${flags ? `  ${flags}` : ''}`
    );
  }
  lines.push('--- log (newest last) ---');
  for (const e of log)
    lines.push(
      `${clock(e.at)}  ${e.kind}${e.requestId ? ` <${e.requestId.slice(0, 8)}>` : ''}${e.detail ? `  ${e.detail}` : ''}`
    );
  return lines.join('\n');
}

/** The diagnostics button keeps connection warnings visible during workspace restoration. */
export function DiagDot({
  onPress,
  getSnapshot,
  getCodeConnection,
  restoringWorkspaces,
}: {
  onPress: () => void;
  getSnapshot: () => RoomSnapshot | null;
  getCodeConnection?: () => CodeConnectionInput | undefined;
  restoringWorkspaces: boolean;
}) {
  const [, refresh] = React.useReducer((tick: number) => tick + 1, 0);
  React.useEffect(() => {
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, []);
  // A restore transition can render between polls. Read the room then too.
  const snap = getSnapshot();
  const code = getCodeConnection && codeConnectionSummary(getCodeConnection(), snap);
  const color = code?.verdict.color ?? dotColor(snap);
  const restoring = restoringWorkspaces && color === GREEN;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={14}
      accessibilityRole="button"
      accessibilityLabel={restoring ? 'Connection diagnostics, restoring workspaces'
        : code ? `Connection diagnostics. ${code.verdict.text}. ${code.rows[1]?.value}.` : 'Connection diagnostics'}
      aria-busy={restoring}
      style={{ width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}
    >
      {restoring ? (
        <ActivityIndicator size="small" color={GREEN} accessible={false} style={{ transform: [{ scale: 0.7 }] }} />
      ) : (
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
      )}
    </Pressable>
  );
}

export type IncidentSend = (
  handlers: {
    onAck: (ack: { written: boolean; path?: string; summary?: string }) => void;
    onError?: (message: string) => void;
  },
  opts?: { focusRequestId?: string; reason?: string }
) => void;

/** Props both platforms take. Split out so the two panels cannot drift in what they accept. */
export interface RoomDiagnosticsProps {
  focusRequestId?: string;
  visible: boolean;
  onClose: () => void;
  getSnapshot: () => RoomSnapshot | null;
  getCodeConnection?: () => CodeConnectionInput | undefined;
  getDiagLog: () => readonly RoomDiagEvent[];
  getLedger: () => readonly TurnRecord[];
  sendIncident: IncidentSend;
  scheme: 'dark' | 'light';
  colors: { card: string; border: string };
}

/** The state of a "Send to Mac" tap (#314 step 4): idle, in flight, or a result banner. */
export type SendState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'ok'; text: string }
  | { kind: 'err'; text: string };
