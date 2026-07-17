import * as React from 'react';
import { View, Text, Pressable, ScrollView, Modal } from 'react-native';
import { Host, Button as UIButton } from '@expo/ui/swift-ui';
import { buttonStyle } from '@/lib/ui/modifiers';
import * as Clipboard from 'expo-clipboard';
import { roomWsUrl, type RoomSnapshot, type RoomDiagEvent, type RoomStatus, type RoomDiagKind, type TurnRecord } from '@/lib/roomClient';
import type { TurnState } from '@/lib/flightRecorder';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { useEnvStore, PROD_API_URL } from '@/stores/envStore';
import { COLORS } from '@/lib/theme';

/**
 * On-device room diagnostics — makes the phone↔Mac connection legible when a
 * chat mysteriously stops responding. The `LucidRoomClient` records every lifecycle event
 * and a live snapshot; this polls both (no per-event re-render on the hot path) and renders
 * status, liveness (last inbound / last keepalive echo), in-flight counts, lifetime counters
 * and a scrolling event log. Copy dumps the whole thing as text to paste into a bug report.
 *
 * Intentionally always on (production too), so real-device failures can be observed and a
 * pattern found — the entry point is just a small status dot in the nav bar.
 */

const MUTED = '#8E8E93';
const GREEN = '#30D158';
const AMBER = '#FF9F0A';
const RED = '#FF453A';
const GRAY = '#636366';

const POLL_MS = 500;

function statusColor(s: RoomStatus): string {
  return s === 'open' ? GREEN : s === 'connecting' ? AMBER : s === 'closed' ? RED : GRAY;
}

/** Dot color that tells the WHOLE truth: green only when the socket is open, the Mac is in this
 *  room, AND the last reply actually landed. Open-but-no-daemon (wrong room / daemon offline)
 *  shows amber; so does a healthy socket whose last turn was abandoned — a green dot must never
 *  sit above a "Mac is offline" toast, nor above a reply that silently vanished (#178). */
function dotColor(snap: RoomSnapshot | null): string {
  if (!snap) return GRAY;
  if (snap.status !== 'open') return statusColor(snap.status);
  if (!snap.daemonConnected) return AMBER;
  if (snap.lastTurnDropped) return AMBER;
  return GREEN;
}

/** The room's actually-dialed URL disagrees with where the room policy says it should be
 *  (always prod, unless the developer "room follows environment" override is on) → the
 *  socket hasn't re-dialed yet (stale bundle, or pre-relaunch). */
function roomMismatch(roomTarget: string, snap: RoomSnapshot | null): boolean {
  return snap != null && roomWsUrl(roomTarget) !== snap.url;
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
};

function closeLabel(code: number | null): string {
  if (code == null) return '—';
  return `${code}${CLOSE_LABELS[code] ? ` · ${CLOSE_LABELS[code]}` : ''}`;
}

const KIND_COLOR: Partial<Record<RoomDiagKind, string>> = {
  open: GREEN,
  pong: GREEN,
  recover: GREEN,
  connect: AMBER,
  reconnect: AMBER,
  keepalive: GRAY,
  presence: '#0A84FF',
  send: '#0A84FF',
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
const TURN_STATE_COLOR: Record<TurnState, string> = {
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
function turnFlags(t: TurnRecord): string {
  const flags: string[] = [];
  if (t.transport === 'outbox') flags.push(t.staleSend ? 'stale-send' : 'outbox');
  if (t.frames > 0) flags.push(`seq${t.seq}`);
  if (t.sessionReset) flags.push('reset');
  if (t.retried) flags.push('retry');
  if (t.pulled) flags.push('pull');
  return flags.join(' ');
}

function ago(now: number, t: number | null): string {
  if (t == null) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s ago`;
}

function clock(at: number): string {
  // HH:MM:SS.mmm — enough to correlate with the Mac's daemon logs.
  return new Date(at).toISOString().substring(11, 23);
}

function buildDump(
  apiUrl: string,
  roomTarget: string,
  snap: RoomSnapshot,
  log: readonly RoomDiagEvent[],
  ledger: readonly TurnRecord[],
): string {
  const now = Date.now();
  const lines: string[] = [];
  lines.push(`Lucid room diagnostics @ ${new Date(now).toISOString()}`);
  lines.push(`env: ${apiUrl}`);
  lines.push(`room policy: ${roomTarget === PROD_API_URL ? 'always prod' : `follows env (${roomTarget})`}`);
  lines.push(`room: ${snap.url}${roomWsUrl(roomTarget) !== snap.url ? '  ⚠︎ MISMATCH — socket not on the room target' : ''}`);
  lines.push(`daemon: ${snap.daemonConnected ? 'online' + (snap.machine ? ' · ' + snap.machine : '') : 'offline (not in this room)'}`);
  lines.push(
    `status=${snap.status} attempt=${snap.attempt} close=${closeLabel(snap.closeCode)} ` +
      `pending=${snap.pending} lost=${snap.lost} outbox=${snap.outbox}`,
  );
  lines.push(
    `lastInbound=${ago(now, snap.lastInboundAt)} lastPong=${ago(now, snap.lastPongAt)} ` +
      `openFor=${snap.lastOpenAt ? Math.round((now - snap.lastOpenAt) / 1000) + 's' : '—'} ` +
      `unansweredKA=${snap.keepalivesSinceProof} pongsSeen=${snap.pongsSeen} ` +
      `maxInboundGap=${Math.round(snap.longestInboundGapMs / 1000)}s`,
  );
  lines.push(`counters: ${Object.entries(snap.counters).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  // The per-message ledger (#314) — keyed by requestId so it joins to the daemon's turn log.
  lines.push('--- turns (newest last) ---');
  for (const t of ledger) {
    const flags = turnFlags(t);
    lines.push(
      `${clock(t.startedAt)}  ${t.kind.padEnd(8)} ${t.state.padEnd(10)} ${t.requestId}` +
        `${flags ? `  ${flags}` : ''}`,
    );
  }
  lines.push('--- log (newest last) ---');
  for (const e of log)
    lines.push(`${clock(e.at)}  ${e.kind}${e.requestId ? ` <${e.requestId.slice(0, 8)}>` : ''}${e.detail ? `  ${e.detail}` : ''}`);
  return lines.join('\n');
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
      <Text style={{ color: MUTED, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: color ?? '#FFFFFF', fontSize: 13, fontFamily: 'Menlo', maxWidth: '62%', textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

/** Just the live status dot, sized for the nav-bar headerRight, that opens the panel. */
export function DiagDot({ onPress, getSnapshot }: { onPress: () => void; getSnapshot: () => RoomSnapshot | null }) {
  const [snap, setSnap] = React.useState<RoomSnapshot | null>(null);
  React.useEffect(() => {
    const id = setInterval(() => setSnap(getSnapshot()), 1000);
    return () => clearInterval(id);
  }, [getSnapshot]);
  return (
    <Pressable onPress={onPress} hitSlop={12} style={{ padding: 4 }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dotColor(snap) }} />
    </Pressable>
  );
}

type IncidentSend = (
  handlers: {
    onAck: (ack: { written: boolean; path?: string; summary?: string }) => void;
    onError?: (message: string) => void;
  },
  opts?: { focusRequestId?: string; reason?: string }
) => void;

export function RoomDiagnostics({
  visible,
  onClose,
  getSnapshot,
  getDiagLog,
  getLedger,
  sendIncident,
  scheme,
  colors,
}: {
  visible: boolean;
  onClose: () => void;
  getSnapshot: () => RoomSnapshot | null;
  getDiagLog: () => readonly RoomDiagEvent[];
  getLedger: () => readonly TurnRecord[];
  sendIncident: IncidentSend;
  scheme: 'dark' | 'light';
  colors: { card: string; border: string };
}) {
  const apiUrl = useEnvStore((s) => s.apiUrl());
  const roomFollowsEnv = useEnvStore((s) => s.roomFollowsEnv);
  // Where the room policy says the socket SHOULD be — prod unless the dev override is on.
  const roomTarget = roomFollowsEnv ? apiUrl : PROD_API_URL;
  const [snap, setSnap] = React.useState<RoomSnapshot | null>(null);
  const [log, setLog] = React.useState<readonly RoomDiagEvent[]>([]);
  const [ledger, setLedger] = React.useState<readonly TurnRecord[]>([]);
  const [now, setNow] = React.useState(() => Date.now());
  const [copied, setCopied] = React.useState(false);
  // 'idle' | 'sending' | a result banner after a "Send to Mac" tap (#314 step 4).
  const [sendState, setSendState] = React.useState<
    { kind: 'idle' } | { kind: 'sending' } | { kind: 'ok'; text: string } | { kind: 'err'; text: string }
  >({ kind: 'idle' });
  const fg = COLORS[scheme].foreground;

  React.useEffect(() => {
    if (!visible) return;
    const tick = () => {
      setSnap(getSnapshot());
      setLog(getDiagLog().slice(-160));
      setLedger(getLedger());
      setNow(Date.now());
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => clearInterval(id);
  }, [visible, getSnapshot, getDiagLog, getLedger]);

  const copy = () => {
    const s = getSnapshot();
    if (!s) return;
    void Clipboard.setStringAsync(buildDump(apiUrl, roomTarget, s, getDiagLog(), getLedger()));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // Ship the recorder to the Mac. The daemon joins + writes the bundle and acks with the class it
  // found; a drop/timeout (usually the Mac not being in the room) settles as an error.
  const send = () => {
    if (sendState.kind === 'sending') return;
    setSendState({ kind: 'sending' });
    sendIncident(
      {
        onAck: (ack) =>
          setSendState(
            ack.written
              ? { kind: 'ok', text: ack.summary || 'Wrote incident bundle on the Mac.' }
              : { kind: 'err', text: 'The Mac couldn’t write the bundle.' }
          ),
        onError: () =>
          setSendState({ kind: 'err', text: 'Couldn’t reach the Mac — is the daemon running?' }),
      },
      { reason: 'manual tap (diagnostics panel)' }
    );
  };

  const liveStale = snap != null && snap.status === 'open' && snap.pongsSeen > 0 && snap.keepalivesSinceProof >= 2;
  const mismatch = roomMismatch(roomTarget, snap);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/* Tap the dimmed backdrop to dismiss; the sheet swallows its own taps (no-op onPress)
          so touches inside it never reach the backdrop. */}
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <Pressable onPress={() => {}} style={{ maxHeight: '82%', backgroundColor: colors.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 28 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dotColor(snap) }} />
              <Text style={{ color: fg, fontSize: 17, fontWeight: '600' }}>Room diagnostics</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {/* Send the recorder to the Mac (#314): paperplane → checkmark once written. */}
              <HeaderGlassButton
                systemImage={sendState.kind === 'ok' ? 'checkmark' : 'paperplane'}
                onPress={send}
              />
              {/* Copy the full dump as a round glass icon (doc.on.doc → checkmark once copied). */}
              <HeaderGlassButton systemImage={copied ? 'checkmark' : 'doc.on.doc'} onPress={copy} />
              {/* Done: a native liquid-glass pill, matching the glass buttons used across the app. */}
              <Host matchContents colorScheme={scheme}>
                <UIButton onPress={onClose} label="Done" modifiers={[buttonStyle('glass')]} />
              </Host>
            </View>
          </View>

          {/* Result of a "Send to Mac" tap — the class the daemon found, or why it couldn't. */}
          {sendState.kind !== 'idle' ? (
            <Text
              style={{
                color:
                  sendState.kind === 'ok' ? GREEN : sendState.kind === 'err' ? RED : MUTED,
                fontSize: 12,
                fontFamily: 'Menlo',
                marginBottom: 8,
              }}
              numberOfLines={3}>
              {sendState.kind === 'sending'
                ? 'Sending incident to the Mac…'
                : sendState.kind === 'ok'
                  ? `✓ ${sendState.text}`
                  : `⚠︎ ${sendState.text}`}
            </Text>
          ) : null}

          {snap ? (
            <>
              <View style={{ marginBottom: 8 }}>
                <Row label="status" value={snap.status} color={statusColor(snap.status)} />
                <Row
                  label="daemon"
                  value={snap.daemonConnected ? `online${snap.machine ? ` · ${snap.machine}` : ''}` : 'offline — not in this room'}
                  color={snap.daemonConnected ? GREEN : RED}
                />
                <Row label="env" value={apiUrl.replace(/^https?:\/\//, '')} />
                <Row label="room policy" value={roomFollowsEnv ? 'follows environment' : 'always prod'} />
                <Row
                  label="room socket"
                  value={snap.url.replace(/^wss?:\/\//, '').replace('/api/room?role=phone', '')}
                  color={mismatch ? AMBER : undefined}
                />
                {mismatch ? (
                  <Text style={{ color: AMBER, fontSize: 12, paddingVertical: 3 }}>
                    ⚠︎ The socket isn’t where the room policy points — reload or relaunch to re-dial.
                  </Text>
                ) : null}
                <Row label="last close" value={closeLabel(snap.closeCode)} color={snap.closeCode ? AMBER : undefined} />
                <Row label="reconnect attempt" value={String(snap.attempt)} color={snap.attempt > 0 ? AMBER : undefined} />
                <Row label="last inbound" value={ago(now, snap.lastInboundAt)} />
                <Row
                  label="longest inbound gap"
                  value={`${Math.round(snap.longestInboundGapMs / 1000)}s`}
                  color={snap.longestInboundGapMs > 30_000 ? AMBER : undefined}
                />
                <Row label="last keepalive echo" value={ago(now, snap.lastPongAt)} color={liveStale ? RED : undefined} />
                <Row label="unanswered keepalives" value={`${snap.keepalivesSinceProof}${snap.pongsSeen === 0 ? ' (server not echoing)' : ''}`} color={liveStale ? RED : undefined} />
                <Row label="in-flight / lost / outbox" value={`${snap.pending} / ${snap.lost} / ${snap.outbox}`} color={snap.lost > 0 ? AMBER : undefined} />
                {snap.lastTurnDropped ? (
                  <Row label="last reply" value="dropped — the Mac may have finished it" color={RED} />
                ) : null}
              </View>

              <Text style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo', marginBottom: 6 }}>
                {Object.entries(snap.counters).map(([k, v]) => `${k}:${v}`).join('  ')}
              </Text>

              {/* Per-message ledger (#314): every prompt turn's outcome, newest first. This is
                  the phone half of an incident bundle — copy joins it to the daemon's turn log. */}
              <Text style={{ color: MUTED, fontSize: 11, marginBottom: 4 }}>
                Recent turns ({ledger.length})
              </Text>
              {ledger.length ? (
                [...ledger].reverse().slice(0, 14).map((t) => {
                  const flags = turnFlags(t);
                  return (
                    <View key={t.requestId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 1.5 }}>
                      <Text style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo' }}>{ago(now, t.startedAt)}</Text>
                      <Text style={{ color: fg, fontSize: 11, fontFamily: 'Menlo', width: 56 }} numberOfLines={1}>{t.kind}</Text>
                      <Text style={{ color: TURN_STATE_COLOR[t.state] ?? fg, fontSize: 11, fontFamily: 'Menlo', fontWeight: '600', width: 66 }}>{t.state}</Text>
                      {flags ? <Text style={{ color: t.staleSend ? RED : MUTED, fontSize: 11, fontFamily: 'Menlo', flex: 1 }} numberOfLines={1}>{flags}</Text> : null}
                    </View>
                  );
                })
              ) : (
                <Text style={{ color: MUTED, fontSize: 12, marginBottom: 4 }}>No turns yet.</Text>
              )}

              <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
              <ScrollView style={{ maxHeight: 320 }} showsVerticalScrollIndicator>
                {[...log].reverse().map((e, i) => (
                  <View key={`${e.at}-${i}`} style={{ flexDirection: 'row', gap: 8, paddingVertical: 1.5 }}>
                    <Text style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo' }}>{clock(e.at).substring(0, 12)}</Text>
                    <Text style={{ color: KIND_COLOR[e.kind] ?? fg, fontSize: 11, fontFamily: 'Menlo', fontWeight: '600', width: 74 }}>{e.kind}</Text>
                    {e.detail ? <Text style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo', flex: 1 }} numberOfLines={1}>{e.detail}</Text> : null}
                  </View>
                ))}
                {log.length === 0 ? <Text style={{ color: MUTED, fontSize: 12 }}>No events yet.</Text> : null}
              </ScrollView>
            </>
          ) : (
            <Text style={{ color: MUTED, fontSize: 13 }}>No client yet.</Text>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
