import { perf } from '@/lib/perfMeter';
import { PerfBlock } from './PerfBlock';
import { CodeConnectionDetails, CodeConnectionHeadline } from './CodeConnectionDetails';
import * as React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  collapseHeartbeats,
  type RoomSnapshot,
  type RoomDiagEvent,
  type TurnRecord,
} from '@/lib/roomClient';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useEnvStore, PROD_API_URL } from '@/stores/envStore';
import { COLORS } from '@/lib/theme';
import {
  ago,
  buildDump,
  clock,
  closeLabel,
  diagTabs,
  healthVerdict,
  codeConnectionSummary,
  codeRelayNote,
  roomMismatch,
  turnFlags,
  AMBER,
  GREEN,
  KIND_COLOR,
  MUTED,
  POLL_MS,
  RED,
  TURN_STATE_COLOR,
  type DiagTab,
  type RoomDiagnosticsProps,
  type SendState,
} from './roomDiag';

/**
 * Android twin of the room diagnostics panel — the one screen that says why a chat stopped
 * answering, so a stub here would leave a broken socket with nothing to read at all.
 *
 * The iOS file is already almost entirely React Native (a Modal, some rows and a scroll area);
 * the only SwiftUI in it is the segmented `[ Connection | Perf | Turns | Log ]` control. So this is not a rewrite,
 * it is the same panel with the four things Android needs:
 *
 * - Material segmented buttons instead of the SwiftUI `Picker`. Hand-rolled rather than taken
 *   from the shim: the shim's segmented picker fills the selected option with the palette accent
 *   and then draws its label in near-black, which on the light scheme is black on black.
 * - `monospace` instead of `Menlo`. There is no Menlo on Android, so every mono column silently
 *   fell back to the default sans and the log stopped lining up — which reads as a layout bug in
 *   a panel whose whole value is columns you can scan.
 * - A real checkbox for "fold keepalives" rather than the `☑`/`☐` glyphs, and icons rather than
 *   the `✓`/`⚠︎` prefixes on the send banner. Those characters render inconsistently across
 *   Android fonts and one of them is a variation-selector sequence.
 * - A drag handle and elevation instead of the hairline border, because this is a bottom sheet
 *   and that is what one looks like here.
 *
 * Everything it reads — the verdict, the colour tables, the copyable dump — comes from
 * `roomDiag.tsx`, shared with iOS. Two phones must not disagree about the same socket.
 */

/** Row label/value pair. The value defaults to the scheme's foreground, NOT white: the iOS file
 *  falls back to `#FFFFFF`, which on a light-mode card is white on white. */
function Row({
  label,
  value,
  color,
  fg,
}: {
  label: string;
  value: string;
  color?: string;
  fg: string;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, { color: color ?? fg }]}>{value}</Text>
    </View>
  );
}

/** Material 3 segmented buttons: one outlined pill, a tonal fill and a tick on the live segment.
 *  The fill is tonal rather than the accent so the label keeps the ordinary foreground colour in
 *  both schemes — an accent fill on the greyscale palette is white or black, and nothing readable
 *  sits on top of both. */
function Segmented({
  options,
  value,
  onChange,
  fg,
  border,
  selectedBg,
}: {
  options: { id: DiagTab; label: string }[];
  value: DiagTab;
  onChange: (v: DiagTab) => void;
  fg: string;
  border: string;
  selectedBg: string;
}) {
  return (
    <View style={[styles.segmented, { borderColor: border }]}>
      {options.map((o, i) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            android_ripple={{ color: '#8E8E9333' }}
            style={[
              styles.segment,
              i > 0 ? { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: border } : null,
              active ? { backgroundColor: selectedBg } : null,
            ]}>
            {active ? <SfIcon name="checkmark" size={14} color={fg} /> : null}
            <Text style={[styles.segmentLabel, { color: fg }]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A Material checkbox, drawn rather than pulled in: 16pt, filled and ticked when on, a plain
 *  outlined square when off. */
function CheckBox({ on, fg, border }: { on: boolean; fg: string; border: string }) {
  return (
    <View
      style={[
        styles.checkbox,
        on ? { backgroundColor: GREEN, borderColor: GREEN } : { borderColor: border },
      ]}>
      {on ? <SfIcon name="checkmark" size={12} color={fg} /> : null}
    </View>
  );
}

export { DiagDot } from './roomDiag';

export function RoomDiagnostics({
  visible,
  onClose,
  getSnapshot,
  getCodeConnection,
  getDiagLog,
  getLedger,
  sendIncident,
  focusRequestId,
  scheme,
  colors,
}: RoomDiagnosticsProps) {
  const apiUrl = useEnvStore((s) => s.apiUrl());
  // Where the room policy says the socket SHOULD be — prod unless the dev override is on.
  // The room is always the prod relay (the daemon dials it unconditionally), which on a
  // dev build is deliberately NOT the REST host — worth showing both so the split is
  // visible here rather than mistaken for a bug elsewhere.
  const roomTarget = PROD_API_URL;
  const [snap, setSnap] = React.useState<RoomSnapshot | null>(null);
  const [log, setLog] = React.useState<readonly RoomDiagEvent[]>([]);
  const [ledger, setLedger] = React.useState<readonly TurnRecord[]>([]);
  const [now, setNow] = React.useState(() => Date.now());
  const [perfReading, setPerfReading] = React.useState(() => perf.read());
  const [copied, setCopied] = React.useState(false);
  const [tab, setTab] = React.useState<DiagTab>(getCodeConnection ? 'connection' : 'turns');
  // Heartbeat is ~half the log and buries the events that matter, so fold it by default.
  const [hideHeartbeats, setHideHeartbeats] = React.useState(true);
  // 'idle' | 'sending' | a result banner after a "Send to Mac" tap (#314 step 4).
  const [sendState, setSendState] = React.useState<SendState>({ kind: 'idle' });
  const fg = COLORS[scheme].foreground;
  const chipBg = scheme === 'dark' ? '#FFFFFF14' : '#0000000D';
  const segmentBg = scheme === 'dark' ? '#FFFFFF1F' : '#00000014';
  // The tick inside a filled checkbox sits on green, so it needs the colour that reads on green
  // rather than the page foreground — which in dark mode would be white on light green.
  const onCheck = '#0B0B0F';

  React.useEffect(() => {
    if (!visible) return;
    const tick = () => {
      setSnap(getSnapshot());
      setLog(getDiagLog().slice(-160));
      setLedger(getLedger());
      setNow(Date.now());
      setPerfReading(perf.read());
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
      { reason: 'manual tap (diagnostics panel)', focusRequestId }
    );
  };

  const liveStale =
    snap != null && snap.status === 'open' && snap.pongsSeen > 0 && snap.keepalivesSinceProof >= 2;
  const mismatch = roomMismatch(roomTarget, snap);
  const codeEvidence = getCodeConnection?.();
  const code = getCodeConnection && codeConnectionSummary(codeEvidence, snap, now);
  const verdict = code?.verdict ?? healthVerdict(snap, now, mismatch, liveStale);
  const relayNote = code && codeRelayNote(codeEvidence, snap, mismatch, liveStale);
  const shownLog = hideHeartbeats ? collapseHeartbeats(log) : log;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}>
      {/* Tap the dim area ABOVE the sheet to dismiss. The sheet is a plain View, NOT a Pressable —
          a Pressable wrapper claims the touch responder and swallows the inner ScrollView's pan,
          which is why the log wouldn't scroll. The backdrop is a separate sibling (so taps inside
          the sheet never reach it) and the opaque sheet needs no dim of its own. */}
      <View style={styles.modalRoot}>
        <Pressable onPress={onClose} style={styles.backdrop} />
        {/* Fixed height so the tab list below can flex:1 and scroll — the whole reason the event
            log used to clip: a shrink-to-fit sheet gives a flex child no room. */}
        <View style={[styles.sheet, { backgroundColor: colors.card }]}>
          {/* The drag handle is decoration here — the sheet is a Modal, not a gesture-driven
              BottomSheet — but it is the shape an Android reader expects at the top of one, and
              it says "this dismisses downward" better than a border does. */}
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          <View style={styles.header}>
            <Text style={[styles.title, { color: fg }]}>Room health</Text>
            <View style={styles.headerActions}>
              {/* Send the recorder to the Mac (#314): paper plane → checkmark once written.
                  `paperplane.fill` rather than iOS's `paperplane`, which has no Android icon and
                  would draw a bare dot. */}
              <HeaderGlassButton
                systemImage={sendState.kind === 'ok' ? 'checkmark' : 'paperplane.fill'}
                onPress={send}
              />
              {/* Copy the full dump (doc.on.doc → checkmark once copied). */}
              <HeaderGlassButton systemImage={copied ? 'checkmark' : 'doc.on.doc'} onPress={copy} />
              <HeaderGlassButton systemImage="xmark" onPress={onClose} />
            </View>
          </View>

          {/* Result of a "Send to Mac" tap — the class the daemon found, or why it couldn't. */}
          {sendState.kind !== 'idle' ? (
            <View style={styles.banner}>
              {sendState.kind === 'ok' ? <SfIcon name="checkmark" size={13} color={GREEN} /> : null}
              {sendState.kind === 'err' ? (
                <SfIcon name="exclamationmark.triangle.fill" size={13} color={RED} />
              ) : null}
              <Text
                style={[
                  styles.bannerText,
                  {
                    color: sendState.kind === 'ok' ? GREEN : sendState.kind === 'err' ? RED : MUTED,
                  },
                ]}
                numberOfLines={3}>
                {sendState.kind === 'sending' ? 'Sending incident to the Mac…' : sendState.text}
              </Text>
            </View>
          ) : null}

          {snap ? (
            <>
              {/* The at-a-glance verdict — the single line that answers "is it OK now?". */}
              {code ? <CodeConnectionHeadline verdict={code.verdict} scheme={scheme} /> : <View style={styles.verdict}>
                <View style={[styles.verdictDot, { backgroundColor: verdict.color }]} />
                <Text style={[styles.verdictText, { color: verdict.color }]} numberOfLines={2}>
                  {verdict.text}
                </Text>
              </View>}

              {/* Segmented tabs. Only the selected view mounts, so there's no nested-scroll
                  conflict. */}
              <Segmented
                options={diagTabs(ledger.length)}
                value={tab}
                onChange={setTab}
                fg={fg}
                border={colors.border}
                selectedBg={segmentBg}
              />

              {tab === 'log' ? (
                <Pressable
                  onPress={() => setHideHeartbeats((v) => !v)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: hideHeartbeats }}
                  android_ripple={{ color: '#8E8E9333' }}
                  hitSlop={8}
                  style={styles.foldRow}>
                  <CheckBox on={hideHeartbeats} fg={onCheck} border={colors.border} />
                  <Text style={[styles.foldLabel, { color: hideHeartbeats ? GREEN : MUTED }]}>
                    fold keepalives
                  </Text>
                </Pressable>
              ) : null}

              {/* The one scroll area. Fills the sheet's remaining height and shows only the tab.
                  Keyed by tab so each one opens at its top instead of at the offset the last
                  tab was left at, which on a short tab is past its end. */}
              <ScrollView key={tab} style={styles.scroll} showsVerticalScrollIndicator>
                {tab === 'connection' ? (
                  <>
                    <View style={styles.rows}>
                      {code ? <CodeConnectionDetails rows={code.rows} scheme={scheme} /> : <Row
                        label="daemon"
                        value={
                          snap.daemonConnected
                            ? `online${snap.machine ? ` · ${snap.machine}` : ''}`
                            : 'offline — not in this room'
                        }
                        color={snap.daemonConnected ? GREEN : RED}
                        fg={fg}
                      />}
                      {relayNote && <Row label="relay check" value={relayNote} fg={fg} />}
                      <Row label="env" value={apiUrl.replace(/^https?:\/\//, '')} fg={fg} />
                      <Row
                        label="room socket"
                        value={snap.url.replace(/^wss?:\/\//, '').replace('/api/room?role=phone', '')}
                        color={mismatch ? AMBER : undefined}
                        fg={fg}
                      />
                      <Row
                        label="last close"
                        value={closeLabel(snap.closeCode)}
                        color={snap.closeCode ? AMBER : undefined}
                        fg={fg}
                      />
                      <Row
                        label="reconnect attempt"
                        value={String(snap.attempt)}
                        color={snap.attempt > 0 ? AMBER : undefined}
                        fg={fg}
                      />
                      <Row label="last inbound" value={ago(now, snap.lastInboundAt)} fg={fg} />
                      <Row
                        label="longest inbound gap"
                        value={`${Math.round(snap.longestInboundGapMs / 1000)}s`}
                        color={snap.longestInboundGapMs > 30_000 ? AMBER : undefined}
                        fg={fg}
                      />
                      <Row
                        label="last keepalive echo"
                        value={ago(now, snap.lastPongAt)}
                        color={liveStale ? RED : undefined}
                        fg={fg}
                      />
                      <Row
                        label="unanswered keepalives"
                        value={`${snap.keepalivesSinceProof}${snap.pongsSeen === 0 ? ' (server not echoing)' : ''}`}
                        color={liveStale ? RED : undefined}
                        fg={fg}
                      />
                      <Row
                        label="in-flight / lost / outbox"
                        value={`${snap.pending} / ${snap.lost} / ${snap.outbox}`}
                        color={snap.lost > 0 ? AMBER : undefined}
                        fg={fg}
                      />
                      {snap.lastTurnDropped ? (
                        <Row
                          label="last reply"
                          value="dropped — the Mac may have finished it"
                          color={RED}
                          fg={fg}
                        />
                      ) : null}
                    </View>
                    {/* Counters as wrapping chips (there are ~14 now) instead of one long mono line. */}
                    <View style={styles.chips}>
                      {Object.entries(snap.counters).map(([k, v]) => (
                        <View key={k} style={[styles.chip, { backgroundColor: chipBg }]}>
                          <Text style={styles.chipText}>{`${k} ${v}`}</Text>
                        </View>
                      ))}
                    </View>
                  </>
                ) : tab === 'perf' ? (
                  <PerfBlock reading={perfReading} fg={fg} accent={fg} />
                ) : tab === 'turns' ? (
                  ledger.length ? (
                    [...ledger].reverse().map((t) => {
                      const flags = turnFlags(t);
                      return (
                        <View key={t.requestId} style={styles.logRow}>
                          <Text style={styles.mono}>{ago(now, t.startedAt)}</Text>
                          <Text style={[styles.mono, { color: fg, width: 56 }]} numberOfLines={1}>
                            {t.kind}
                          </Text>
                          <Text
                            style={[
                              styles.mono,
                              styles.monoStrong,
                              { color: TURN_STATE_COLOR[t.state] ?? fg, width: 76 },
                            ]}
                            numberOfLines={1}>
                            {t.state}
                          </Text>
                          {flags ? (
                            <Text
                              style={[styles.mono, { color: t.staleSend ? RED : MUTED, flex: 1 }]}
                              numberOfLines={1}>
                              {flags}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })
                  ) : (
                    <Text style={styles.empty}>No turns yet.</Text>
                  )
                ) : shownLog.length ? (
                  [...shownLog].reverse().map((e, i) => (
                    <View key={`${e.at}-${i}`} style={styles.logRow}>
                      <Text style={styles.mono}>{clock(e.at).substring(0, 12)}</Text>
                      <Text
                        style={[
                          styles.mono,
                          styles.monoStrong,
                          { color: KIND_COLOR[e.kind] ?? fg, width: 74 },
                        ]}>
                        {e.kind}
                      </Text>
                      {e.detail ? (
                        <Text style={[styles.mono, { flex: 1 }]} numberOfLines={1}>
                          {e.detail}
                        </Text>
                      ) : null}
                    </View>
                  ))
                ) : (
                  <Text style={styles.empty}>No events yet.</Text>
                )}
              </ScrollView>
            </>
          ) : (
            <Text style={[styles.empty, { fontSize: 13 }]}>No client yet.</Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    height: '86%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 20,
    elevation: 8,
  },
  handle: {
    width: 32,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 8,
    opacity: 0.6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: { fontSize: 17, fontWeight: '600' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginBottom: 8 },
  bannerText: { flex: 1, fontSize: 12, fontFamily: 'monospace' },
  verdict: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  verdictDot: { width: 8, height: 8, borderRadius: 4 },
  verdictText: { flex: 1, fontSize: 14, fontWeight: '600' },
  rows: { marginBottom: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  rowLabel: { color: MUTED, fontSize: 13 },
  rowValue: { fontSize: 13, fontFamily: 'monospace', maxWidth: '62%', textAlign: 'right' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  chip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  chipText: { color: MUTED, fontSize: 11, fontFamily: 'monospace' },
  segmented: {
    flexDirection: 'row',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 100,
    overflow: 'hidden',
    marginBottom: 8,
  },
  // Grows from its own width rather than `flex: 1`. Four equal quarters of a 360dp phone are too
  // narrow for "Connection" plus the tick, so the long label takes what it needs and "Log" gives
  // up the difference. 44 high so it is a thumb-sized target.
  segment: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 8,
  },
  segmentLabel: { fontSize: 13, fontWeight: '600' },
  checkbox: {
    width: 16,
    height: 16,
    borderRadius: 3,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    marginBottom: 2,
  },
  foldLabel: { fontSize: 12 },
  scroll: { flex: 1 },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 1.5 },
  mono: { color: MUTED, fontSize: 11, fontFamily: 'monospace' },
  monoStrong: { fontWeight: '600' },
  empty: { color: MUTED, fontSize: 12 },
});
