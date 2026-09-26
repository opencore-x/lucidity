import { commandEventRecorder } from '@/lib/commandEventRecorder';
import { apiClient } from './client';

/**
 * What was said to Fast mode and Chat, for the review that looks for improvements. Never awaited
 * by anything the person is waiting on, and a failure to record is only a missing row.
 */
export const commandEventsApi = commandEventRecorder(apiClient);
