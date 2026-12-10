import { useCallback, useEffect, useRef, useState } from 'react';
import type { AutomationJobRow, WebhookRow } from '../src/automations';
import { emptyRows, finishRefresh, startRefresh, type AutomationRowsState, type RowsResult } from '../src/automationRows';
import { api, errorText } from './api';

const settle = <T,>(request: Promise<T[]>): Promise<RowsResult<T>> =>
  request.then(items => ({ items }), cause => ({ error: errorText(cause) }));

/** Rows live as long as the caller, so reopening the overlay shows them at once while a refresh runs behind. */
export function useAutomationRows(scope: string | undefined) {
  const [state, setState] = useState<AutomationRowsState>(emptyRows);
  const latest = useRef(0);
  const refresh = useCallback(() => {
    if (!scope || !api) return;
    const id = ++latest.current;
    setState(startRefresh);
    void Promise.all([
      settle<AutomationJobRow>(api.request('automationJobs', undefined)),
      settle<WebhookRow>(api.request('webhookAutomations', undefined)),
    ]).then(([jobs, webhooks]) => {
      if (id === latest.current) setState(previous => finishRefresh(previous, jobs, webhooks));
    });
  }, [scope]);
  useEffect(() => {
    refresh();
    return () => { latest.current++; };
  }, [refresh]);
  return { ...state, refresh };
}
