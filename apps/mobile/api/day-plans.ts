import type { ComputerProvider, DayPlan, DayPlanResponse, PlanInterpretation, PlanTask, SaveDayPlan } from '@lucidity/shared';
import { interpretDailyPlan, type PlanningProgress } from '../lib/day-plan-interpretation';
import { preparePlanningComputer, requirePlanningComputer, thinkAboutDay } from '../lib/day-plan-thinking';
import { apiClient, apiFetch } from './client';

export const dayPlansApi = {
  async get(date: string, signal?: AbortSignal): Promise<DayPlanResponse> {
    const response = await apiFetch(`/api/day-plans/${date}`, { signal });
    if (response.status === 404) throw new PlanningUnavailableError();
    if (!response.ok) throw new Error('Couldn’t load your plan. Check your connection and try again.');
    return response.json();
  },
  save: (date: string, input: SaveDayPlan) => apiClient<DayPlan>(`/api/day-plans/${date}`, { method: 'PUT', body: JSON.stringify(input) }),
  interpret: async (text: string, signal: AbortSignal, provider: ComputerProvider, progress?: (state: PlanningProgress) => void) => {
    await preparePlanningComputer(provider, signal);
    return interpretDailyPlan(text, {
      check: () => { requirePlanningComputer(provider); },
      context: (signal) => apiClient('/api/day-plans/context', { signal }),
      think: (words, context, signal) => thinkAboutDay(words, context, signal, provider),
      candidates: (text, extraction, signal) => apiClient('/api/day-plans/candidates', { method: 'POST', body: JSON.stringify({ text, extraction }), signal }),
      review: (input, signal) => apiClient<PlanInterpretation>('/api/day-plans/review', { method: 'POST', body: JSON.stringify(input), signal }),
    }, signal, progress);
  },
  search: (text: string, signal?: AbortSignal) => apiClient<PlanTask[]>(`/api/day-plans/tasks?q=${encodeURIComponent(text)}`, { signal }),
};

/** Allows an older API to keep serving the existing Dashboard during rollout. */
export class PlanningUnavailableError extends Error {
  constructor() { super('Daily planning is not available on this server yet.'); }
}
