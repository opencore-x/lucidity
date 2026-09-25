import type { Availability } from '@lucidity/shared';
import type { ProjectCapture } from './project-capture';

export type ProjectCaptureNoticeProps = {
  message: string;
  spinning: boolean;
  onPress: () => void;
  onRemove?: () => void;
  bottomInset: number;
};

export function projectCaptureStatus(
  request: ProjectCapture,
  network: string,
  availability: Availability
) {
  if (request.state === 'done')
    return { title: `${request.projectName ?? 'Project'} created`, spinning: false };
  if (request.state === 'needs_input')
    return { title: 'Needs your input', detail: request.note, spinning: false };
  if (request.state === 'failed')
    return {
      title: 'Project wasn’t created · tap to retry',
      detail: request.note,
      spinning: false,
    };
  if (network === 'offline')
    return {
      title: 'Project draft saved · waiting for connection',
      spinning: false,
      detail: 'Saved on this device. It will sync when you’re connected and the app is open.',
    };
  if (!request.plan && !availability.canSend) {
    const title =
      availability.state === 'network'
        ? 'Waiting for connection'
        : availability.state === 'offline'
          ? 'Waiting for your computer'
          : availability.state === 'never_paired'
            ? 'Connect a computer to process this request'
            : availability.state === 'update'
              ? 'Computer update needed'
              : availability.state === 'other_device'
                ? 'Waiting for control on this device'
                : availability.state === 'provider'
                  ? 'AI connection needs attention'
                  : 'Checking availability';
    return {
      title,
      detail: 'Your request is saved here. It will continue when available with the app open.',
      spinning: false,
    };
  }
  if (request.state === 'planning') return { title: 'Preparing your project…', spinning: true };
  if (request.state === 'saving') return { title: 'Saving your project…', spinning: true };
  return {
    title: 'Waiting to sync',
    detail: 'Your request is saved here and will retry automatically.',
    spinning: false,
  };
}
