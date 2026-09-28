import type { DayPlanningContext } from '@lucidity/shared';
import { apiClient } from './api';
export function requirePlanningComputer() {}
export function thinkAboutDay(text: string, context: DayPlanningContext, signal: AbortSignal) {
  return apiClient('/__preview/think', { method: 'POST', body: JSON.stringify({ text, context }), signal });
}
