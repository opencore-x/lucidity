// Synthetic OS boundary: the production lifecycle reads a response retained while closed.
// This never schedules a native notification or contacts a push provider.
import type { NotificationResponse } from 'expo-notifications';
let response: NotificationResponse | null = null;
let sequence = 0;
export function retainResponse(accountId: string, followupId: string) {
  response = {
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: {
      date: Date.now(),
      request: {
        identifier: `followup-preview-${++sequence}`,
        trigger: { type: 'push' },
        content: {
          title: 'Lucidity reminder',
          subtitle: null,
          body: 'You have a private follow-up to review.',
          categoryIdentifier: null,
          sound: null,
          launchImageName: null,
          badge: null,
          attachments: [],
          threadIdentifier: null,
          data: { accountId, followupId },
        },
      },
    },
  };
}
export async function getLastNotificationResponseAsync() {
  return response;
}
export async function clearLastNotificationResponseAsync() {
  response = null;
}
export function addNotificationResponseReceivedListener() {
  return { remove() {} };
}
