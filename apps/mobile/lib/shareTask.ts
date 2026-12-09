import { Alert, Platform, Share } from 'react-native';
import { TaskShareTargetSchema, taskSharePath, type TaskShareTarget } from '@lucidity/shared';

let sharing = false;

export function canShareTask(target: TaskShareTarget): boolean {
  return TaskShareTargetSchema.safeParse(target).success;
}

export function taskShareUrl(target: TaskShareTarget): string {
  return `https://lucidity.build${taskSharePath(target)}`;
}

export async function shareTask(target: TaskShareTarget, title = 'Comment in Lucidity') {
  if (sharing) return;
  if (!canShareTask(target)) {
    Alert.alert('Not ready to share', 'Wait for this task or comment to finish syncing, then try again.');
    return;
  }
  sharing = true;
  try {
    const url = taskShareUrl(target);
    await Share.share(Platform.OS === 'ios'
      ? { title, message: title, url }
      : { title, message: `${title}\n${url}` },
    { subject: title, dialogTitle: target.commentId ? 'Share comment' : 'Share task' });
  } catch {
    Alert.alert('Could not share', 'Please try again.');
  } finally {
    sharing = false;
  }
}
