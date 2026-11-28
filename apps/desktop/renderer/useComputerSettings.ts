import { useCallback, useEffect, useRef, useState } from 'react';
import type { DaemonConfigPatch } from '@lucidity/shared';
import type { ConnectionView } from '../src/protocol';
import type { ComputerSettingsState } from '../src/computerSettings';
import { api, errorText } from './api';
import { draftFrom, restartPatch, validateRestartPatch, type RestartDraft } from './computerSettingsDraft';

type Loaded = { server: ComputerSettingsState; base: ComputerSettingsState['config']; draft: RestartDraft };
const online = (view: ConnectionView | null) => !!(view?.auth === 'signed-in' && view.connected && view.presence?.daemonConnected && view.workReady !== false);
const identity = (view: ConnectionView | null) => `${view?.account?.id ?? ''}:${view?.presence?.computer?.id ?? ''}`;

export function useComputerSettings(readConfig = true) {
  const [connection, setConnection] = useState<ConnectionView | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [restarting, setRestarting] = useState(false);
  const generation = useRef(0), alive = useRef(true), mutating = useRef(false);
  const reading = useRef<number | null>(null);
  const readsConfig = useRef(readConfig);
  readsConfig.current = readConfig;
  const restart = useRef<{ offline: boolean; deadline: number } | null>(null);
  const dirty = !!loaded && Object.keys(restartPatch(loaded.base, loaded.draft)).length > 0;
  const current = useRef({ connection, loaded, dirty }); current.current = { connection, loaded, dirty };

  const load = useCallback(async (discard = false) => {
    const state = current.current;
    if (!readsConfig.current || mutating.current || (!discard && (state.dirty || reading.current !== null)) || !online(state.connection)) return;
    const token = ++generation.current, owner = identity(state.connection);
    reading.current = token;
    setLoading(true);
    try {
      const server = await api.request('computerSettings', undefined);
      if (!alive.current || token !== generation.current || owner !== identity(current.current.connection)) return;
      // A refresh already in flight must not replace a draft typed while it was loading.
      if (!discard && current.current.dirty) return;
      setLoaded({ server, base: server.config, draft: draftFrom(server.config) });
      setError('');
      if (restart.current?.offline) { restart.current = null; setRestarting(false); setNotice('Lucid restarted. Settings are up to date.'); }
    } catch (cause) {
      if (alive.current && token === generation.current && !restart.current) setError(errorText(cause));
    } finally {
      if (reading.current === token) reading.current = null;
      if (alive.current && token === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    let revision = 0;
    const apply = (view: ConnectionView) => {
      const previous = current.current.connection;
      const changed = previous && identity(previous) !== identity(view);
      current.current.connection = view;
      if (changed) {
        generation.current++; restart.current = null; mutating.current = false; reading.current = null;
        current.current.loaded = null; current.current.dirty = false;
        setLoaded(null); setBusy(false); setLoading(false); setRestarting(false); setError(''); setNotice('');
      }
      if (restart.current && !online(view)) restart.current.offline = true;
      setConnection(view);
      if (online(view) && (!online(previous) || changed)) void load();
    };
    const unsubscribe = api.subscribe(event => {
      if (event.type === 'connection') { revision++; apply(event.connection); }
    });
    void api.request('connection', undefined).then(view => { if (alive.current && !revision) apply(view); }, cause => { if (alive.current) setError(errorText(cause)); });
    const refresh = () => { if (!restart.current) void load(); };
    window.addEventListener('focus', refresh);
    const timer = setInterval(() => {
      if (restart.current) {
        if (Date.now() >= restart.current.deadline) {
          restart.current = null; setRestarting(false); setLoading(false);
          setError('Settings were saved, but the restart could not be confirmed. Reload settings when Lucid reconnects.');
        } else if (restart.current.offline) void load();
      } else if (!document.hidden) void load();
    }, 5000);
    return () => { alive.current = false; generation.current++; unsubscribe(); clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [load]);
  useEffect(() => { if (readConfig) void load(); }, [readConfig, load]);

  const edit = (patch: Partial<RestartDraft>) => {
    generation.current++; reading.current = null; setLoading(false); setNotice('');
    setLoaded(value => value ? { ...value, draft: { ...value.draft, ...patch } } : value);
  };
  const save = async (patch: DaemonConfigPatch, needsRestart: boolean) => {
    const state = current.current;
    if (!state.loaded || mutating.current || restart.current) return;
    const token = ++generation.current; reading.current = null;
    mutating.current = true; setBusy(true); setLoading(false); setError(''); setNotice('');
    try {
      const server = await api.request('saveComputerSettings', { computerId: state.loaded.server.computerId,
        expected: needsRestart ? state.loaded.base : state.loaded.server.config, patch, restart: needsRestart });
      if (!alive.current || token !== generation.current) return;
      setLoaded(value => value ? { server,
        ...(needsRestart || !state.dirty ? { base: server.config, draft: draftFrom(server.config) } : { base: value.base, draft: value.draft }) } : value);
      if (server.restarting) {
        restart.current = { offline: !online(current.current.connection), deadline: Date.now() + 60_000 };
        setRestarting(true); setNotice('Settings saved. Restarting Lucid…');
      } else if (server.needsRestart) {
        setError('Settings were saved, but Lucid still needs a restart. Reopen Computer settings after restarting Lucid.');
      } else setNotice('Saved on your computer.');
    } catch (cause) { if (alive.current && token === generation.current) setError(errorText(cause)); }
    finally { if (alive.current && token === generation.current) { mutating.current = false; setBusy(false); } }
  };
  const preparedPatch = () => {
    if (!loaded) return null;
    try { return validateRestartPatch(restartPatch(loaded.base, loaded.draft)); }
    catch (cause) { setError(errorText(cause)); return null; }
  };
  const takeControl = async () => {
    setError(''); setBusy(true);
    try {
      const view = await api.request('takeControl', undefined);
      if (alive.current) { current.current.connection = view; setConnection(view); await load(); }
    } catch (cause) { if (alive.current) setError(errorText(cause)); }
    finally { if (alive.current) setBusy(false); }
  };
  return { connection, loaded, dirty, loading, busy, error, notice, restarting, load, edit, save, preparedPatch, takeControl,
    writable: online(connection) && connection?.presence?.readOnly === false && !busy && !restarting,
    connected: online(connection) };
}
