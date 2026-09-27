import type { DayPlan, DayPlanResponse, PlanInterpretation, PlanTask, SaveDayPlan } from '@lucidity/shared';
import { apiClient, apiFetch } from './client';

export const dayPlansApi = {
  async get(date: string, signal?: AbortSignal): Promise<DayPlanResponse> {
    const response = await apiFetch(`/api/day-plans/${date}`, { signal });
    if (response.status === 404) throw new PlanningUnavailableError();
    if (!response.ok) throw new Error('Couldn’t load your plan. Check your connection and try again.');
    return response.json();
  },
  save: (date: string, input: SaveDayPlan) => apiClient<DayPlan>(`/api/day-plans/${date}`, { method: 'PUT', body: JSON.stringify(input) }),
  interpret: (text: string) => apiClient<PlanInterpretation>('/api/day-plans/interpret', { method: 'POST', body: JSON.stringify({ text }) }),
  search: (text: string, signal?: AbortSignal) => apiClient<PlanTask[]>(`/api/day-plans/tasks?q=${encodeURIComponent(text)}`, { signal }),
};

/** Allows an older API to keep serving the existing Dashboard during rollout. */
export class PlanningUnavailableError extends Error {
  constructor() { super('Daily planning is not available on this server yet.'); }
}
