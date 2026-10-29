import { z } from 'zod';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { ROOM_API_URL } from '@/stores/envStore';
import { ActivityResponse, CodingActivity, useCodingActivitySetting } from '@/lib/codingActivity';

export function useNativeCodingActivities() {
  const { isLoaded, userId, sessionId, getToken } = useAuth();
  useEffect(() => {
    if (!isLoaded || !CodingActivity) return;
    const native = CodingActivity;
    let cancelled = false, busy = false;
    const apiURL = ROOM_API_URL.replace(/\/$/, '');
    const refresh = async () => {
      if (busy || cancelled || AppState.currentState !== 'active') return;
      busy = true;
      try {
        const enabled = await native.configure(userId ?? null, sessionId ?? null);
        if (cancelled) return;
        useCodingActivitySetting.setState({ enabled });
        if (!userId || !sessionId) return;
        const token = await getToken(); if (!token || cancelled) return;
        const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
        const response = await fetch(`${apiURL}/api/coding-activities`, { headers, signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('Could not check Live Activities. Try again when connected.');
        const data = ActivityResponse.parse(await response.json());
        if (cancelled) return;
        useCodingActivitySetting.setState({ available: data.available, error: null });
        if (!enabled || !data.available || !data.activity?.state.connected || data.activity.state.running === 0) return;
        const credential = await native.prepare(apiURL);
        if (cancelled) return;
        let expiresAt = credential.expiresAt;
        if (!credential.registered) {
          const enrollment = await fetch(`${apiURL}/api/coding-activities/credential`, { method: 'PUT', headers,
            signal: AbortSignal.timeout(8000), body: JSON.stringify({ id: credential.id, token: credential.token,
              appId: credential.appId, environment: credential.environment, computerId: data.activity.computerId }) });
          if (!enrollment.ok) throw new Error('Could not start following sessions. Reconnect your computer and try again.');
          const result = zExpiration.parse(await enrollment.json()); expiresAt = result.expiresAt;
        }
        if (!cancelled) await native.start(credential.id, data.activity.computerId, expiresAt, JSON.stringify(data.activity.state));
      } catch (error) {
        if (!cancelled) useCodingActivitySetting.setState({ error: error instanceof Error ? error.message : 'Could not start Live Activities.' });
      } finally { busy = false; }
    };
    useCodingActivitySetting.setState({ refresh });
    void refresh();
    const timer = setInterval(() => { if (useCodingActivitySetting.getState().enabled) void refresh(); }, 10_000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { cancelled = true; clearInterval(timer); listener.remove(); };
  }, [isLoaded, userId, sessionId, getToken]);
}
const zExpiration = z.object({ expiresAt: z.number().positive() });
