import type { AutomationJobRow, WebhookRow } from './automations.js';

export interface AutomationRowsState {
  jobs?: AutomationJobRow[];
  webhooks?: WebhookRow[];
  problems: string[];
  loading: boolean;
}

export type RowsResult<T> = { items: T[] } | { error: string };

export const emptyRows: AutomationRowsState = { problems: [], loading: false };

/** A refresh keeps whatever rows it already had until a fresh answer replaces them. */
export function startRefresh(state: AutomationRowsState): AutomationRowsState {
  return state.loading ? state : { ...state, loading: true };
}

export function finishRefresh(state: AutomationRowsState, jobs: RowsResult<AutomationJobRow>, webhooks: RowsResult<WebhookRow>): AutomationRowsState {
  return {
    jobs: 'items' in jobs ? jobs.items : state.jobs,
    webhooks: 'items' in webhooks ? webhooks.items : state.webhooks,
    problems: [...new Set([jobs, webhooks].flatMap(result => 'error' in result ? [result.error] : []))],
    loading: false,
  };
}
