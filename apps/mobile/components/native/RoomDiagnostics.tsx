import { perf } from '@/lib/perfMeter';
import { PerfBlock } from './PerfBlock';
import { CodeConnectionDetails, CodeConnectionHeadline } from './CodeConnectionDetails';
import * as React from 'react';
import { View, Text, Pressable, ScrollView, Modal } from 'react-native';
import { Host, Picker, Text as UIText } from '@expo/ui/swift-ui';
import { controlSize, pickerStyle, tag } from '@/lib/ui/modifiers';
import * as Clipboard from 'expo-clipboard';
import {
  collapseHeartbeats,
  type RoomSnapshot,
  type RoomDiagEvent,
  type TurnRecord,
} from '@/lib/roomClient';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { useEnvStore, PROD_API_URL } from '@/stores/envStore';
import { COLORS } from '@/lib/theme';
import { useColorScheme } from '@/hooks/useColorScheme';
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
 * On-device room diagnostics — makes the phone↔Mac connection legible when a
 * chat mysteriously stops responding. The `LucidRoomClient` records every lifecycle event
 * and a live snapshot; this polls both (no per-event re-render on the hot path) and renders
 * a one-line health verdict, then a `[ Connection | Perf | Turns | Log ]` segmented control over a
 * single scroll area. Copy and Send to Mac dump everything as text, whichever tab is showing.
 *
 * The sheet is a pinned top block (title, buttons, verdict, tabs) + ONE scrolling area (only the
 * selected tab is mounted), so every view reaches its end. The connection rows, the meter and the
 * counters used to be pinned above the lists too, and on a small phone they pushed the turn list
 * and the log past the bottom of the sheet with nothing left to scroll (#506).
 *
 * Intentionally always on (production too), so real-device failures can be observed and a
 * pattern found — the entry point is just a small status dot in the nav bar.
 *
 * The verdicts, colour tables and text dump live in `roomDiag.tsx`, shared with the Android twin
 * — two phones must never disagree about the same socket. `DiagDot` comes from there too and is
 * re-exported here so call sites keep importing it from this module.
 */
export { DiagDot } from './roomDiag';

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  // Not `?? '#FFFFFF'`: the sheet sits on `colors.card`, which is WHITE in light mode, so every
  // uncoloured value here (env, room socket, last inbound, the counters) was white on white.
  const { colorScheme } = useColorScheme();
  const fallback = COLORS[colorScheme === 'dark' ? 'dark' : 'light'].foreground;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
      <Text style={{ color: MUTED, fontSize: 13 }}>{label}</Text>
      <Text
        style={{
          color: color ?? fallback,
          fontSize: 13,
          fontFamily: 'Menlo',
          maxWidth: '62%',
          textAlign: 'right',
        }}>
        {value}
      </Text>
    </View>
  );
}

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
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/* Tap the dim area ABOVE the sheet to dismiss. The sheet is a plain View, NOT a Pressable —
          a Pressable wrapper claims the touch responder and swallows the inner ScrollView's pan,
          which is why the log wouldn't scroll. The backdrop is a separate sibling (so taps inside
          the sheet never reach it) and the opaque sheet needs no dim of its own. */}
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }} />
        {/* Fixed height so the tab list below can flex:1 and scroll — the whole reason the event
            log used to clip: a shrink-to-fit sheet gives a flex child no room. */}
        <View
          style={{
            height: '86%',
            backgroundColor: colors.card,
            borderTopLeftRadius: 18,
            borderTopRightRadius: 18,
            borderWidth: 1,
            borderColor: colors.border,
            paddingHorizontal: 18,
            paddingTop: 14,
            paddingBottom: 20,
          }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10,
            }}>
            <Text style={{ color: fg, fontSize: 17, fontWeight: '600' }}>Room health</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {/* Send the recorder to the Mac (#314): paperplane → checkmark once written. */}
              <HeaderGlassButton
                systemImage={sendState.kind === 'ok' ? 'checkmark' : 'paperplane'}
                onPress={send}
              />
              {/* Copy the full dump as a round glass icon (doc.on.doc → checkmark once copied). */}
              <HeaderGlassButton systemImage={copied ? 'checkmark' : 'doc.on.doc'} onPress={copy} />
              {/* Close: a round glass xmark, matching the send/copy icons so all three read as one set. */}
              <HeaderGlassButton systemImage="xmark" onPress={onClose} />
            </View>
          </View>

          {/* Result of a "Send to Mac" tap — the class the daemon found, or why it couldn't. */}
          {sendState.kind !== 'idle' ? (
            <Text
              style={{
                color: sendState.kind === 'ok' ? GREEN : sendState.kind === 'err' ? RED : MUTED,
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
              {/* The at-a-glance verdict — the single line that answers "is it OK now?". */}
              {code ? <CodeConnectionHeadline verdict={code.verdict} scheme={scheme} /> : <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <View
                  style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: verdict.color }}
                />
                <Text
                  style={{ color: verdict.color, fontSize: 14, fontWeight: '600', flex: 1 }}
                  numberOfLines={2}>
                  {verdict.text}
                </Text>
              </View>}

              {/* Segmented tabs. Only the selected view mounts, so there's no nested-scroll
                  conflict. `large` because the regular control is 32pt tall, under a thumb's 44. */}
              <Host matchContents colorScheme={scheme} style={{ marginBottom: 8 }}>
                <Picker
                  selection={tab}
                  onSelectionChange={(v) => setTab(v as DiagTab)}
                  modifiers={[pickerStyle('segmented'), controlSize('large')]}>
                  {diagTabs(ledger.length).map((t) => (
                    <UIText key={t.id} modifiers={[tag(t.id)]}>
                      {t.label}
                    </UIText>
                  ))}
                </Picker>
              </Host>

              {tab === 'log' ? (
                <Pressable
                  onPress={() => setHideHeartbeats((v) => !v)}
                  hitSlop={8}
                  style={{ paddingVertical: 4, marginBottom: 2 }}>
                  <Text style={{ color: hideHeartbeats ? GREEN : MUTED, fontSize: 12 }}>
                    {`${hideHeartbeats ? '☑' : '☐'}  fold keepalives`}
                  </Text>
                </Pressable>
              ) : null}

              {/* The one scroll area. Fills the sheet's remaining height and shows only the tab.
                  Keyed by tab so each one opens at its top instead of at the offset the last
                  tab was left at, which on a short tab is past its end. */}
              <ScrollView key={tab} style={{ flex: 1 }} showsVerticalScrollIndicator>
                {tab === 'connection' ? (
                  <>
                    <View style={{ marginBottom: 8 }}>
                      {code ? <CodeConnectionDetails rows={code.rows} scheme={scheme} /> : <Row
                        label="daemon"
                        value={
                          snap.daemonConnected
                            ? `online${snap.machine ? ` · ${snap.machine}` : ''}`
                            : 'offline — not in this room'
                        }
                        color={snap.daemonConnected ? GREEN : RED}
                      />}
                      {relayNote && <Row label="relay check" value={relayNote} />}
                      <Row label="env" value={apiUrl.replace(/^https?:\/\//, '')} />
                      <Row
                        label="room socket"
                        value={snap.url.replace(/^wss?:\/\//, '').replace('/api/room?role=phone', '')}
                        color={mismatch ? AMBER : undefined}
                      />
                      <Row
                        label="last close"
                        value={closeLabel(snap.closeCode)}
                        color={snap.closeCode ? AMBER : undefined}
                      />
                      <Row
                        label="reconnect attempt"
                        value={String(snap.attempt)}
                        color={snap.attempt > 0 ? AMBER : undefined}
                      />
                      <Row label="last inbound" value={ago(now, snap.lastInboundAt)} />
                      <Row
                        label="longest inbound gap"
                        value={`${Math.round(snap.longestInboundGapMs / 1000)}s`}
                        color={snap.longestInboundGapMs > 30_000 ? AMBER : undefined}
                      />
                      <Row
                        label="last keepalive echo"
                        value={ago(now, snap.lastPongAt)}
                        color={liveStale ? RED : undefined}
                      />
                      <Row
                        label="unanswered keepalives"
                        value={`${snap.keepalivesSinceProof}${snap.pongsSeen === 0 ? ' (server not echoing)' : ''}`}
                        color={liveStale ? RED : undefined}
                      />
                      <Row
                        label="in-flight / lost / outbox"
                        value={`${snap.pending} / ${snap.lost} / ${snap.outbox}`}
                        color={snap.lost > 0 ? AMBER : undefined}
                      />
                      {snap.lastTurnDropped ? (
                        <Row
                          label="last reply"
                          value="dropped — the Mac may have finished it"
                          color={RED}
                        />
                      ) : null}
                    </View>
                    {/* Counters as wrapping chips (there are ~14 now) instead of one long monospace line. */}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                      {Object.entries(snap.counters).map(([k, v]) => (
                        <View
                          key={k}
                          style={{
                            backgroundColor: chipBg,
                            borderRadius: 6,
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                          }}>
                          <Text
                            style={{
                              color: MUTED,
                              fontSize: 11,
                              fontFamily: 'Menlo',
                            }}>{`${k} ${v}`}</Text>
                        </View>
                      ))}
                    </View>
                  </>
                ) : tab === 'perf' ? (
                  <PerfBlock
                    reading={perfReading}
                    fg={fg}
                    accent={scheme === 'dark' ? '#0A84FF' : '#007AFF'}
                  />
                ) : tab === 'turns' ? (
                  ledger.length ? (
                    [...ledger].reverse().map((t) => {
                      const flags = turnFlags(t);
                      return (
                        <View
                          key={t.requestId}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            paddingVertical: 1.5,
                          }}>
                          <Text style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo' }}>
                            {ago(now, t.startedAt)}
                          </Text>
                          <Text
                            style={{ color: fg, fontSize: 11, fontFamily: 'Menlo', width: 56 }}
                            numberOfLines={1}>
                            {t.kind}
                          </Text>
                          <Text
                            style={{
                              color: TURN_STATE_COLOR[t.state] ?? fg,
                              fontSize: 11,
                              fontFamily: 'Menlo',
                              fontWeight: '600',
                              width: 76,
                            }}
                            numberOfLines={1}>
                            {t.state}
                          </Text>
                          {flags ? (
                            <Text
                              style={{
                                color: t.staleSend ? RED : MUTED,
                                fontSize: 11,
                                fontFamily: 'Menlo',
                                flex: 1,
                              }}
                              numberOfLines={1}>
                              {flags}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })
                  ) : (
                    <Text style={{ color: MUTED, fontSize: 12 }}>No turns yet.</Text>
                  )
                ) : shownLog.length ? (
                  [...shownLog].reverse().map((e, i) => (
                    <View
                      key={`${e.at}-${i}`}
                      style={{ flexDirection: 'row', gap: 8, paddingVertical: 1.5 }}>
                      <Text style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo' }}>
                        {clock(e.at).substring(0, 12)}
                      </Text>
                      <Text
                        style={{
                          color: KIND_COLOR[e.kind] ?? fg,
                          fontSize: 11,
                          fontFamily: 'Menlo',
                          fontWeight: '600',
                          width: 74,
                        }}>
                        {e.kind}
                      </Text>
                      {e.detail ? (
                        <Text
                          style={{ color: MUTED, fontSize: 11, fontFamily: 'Menlo', flex: 1 }}
                          numberOfLines={1}>
                          {e.detail}
                        </Text>
                      ) : null}
                    </View>
                  ))
                ) : (
                  <Text style={{ color: MUTED, fontSize: 12 }}>No events yet.</Text>
                )}
              </ScrollView>
            </>
          ) : (
            <Text style={{ color: MUTED, fontSize: 13 }}>No client yet.</Text>
          )}
        </View>
      </View>
    </Modal>
  );
}
