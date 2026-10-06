import {
  literalProjectPlan,
  projectInputNeedsPlanning,
} from '@lucidity/shared';
import { RetryProjectCapture, type ProjectCapture } from '../project-capture';
import { saveCapturedProjectAction } from './task-context-store';
import type { TaskRuntime } from './task-runtime';

export type ProjectCaptureRuntime = TaskRuntime & {
  accountId: string;
  apiUrl: string;
};

export async function saveLocalProjectCapture(
  capture: ProjectCapture,
  signal: AbortSignal,
  scope: { accountId: string; apiUrl: string },
  runtime: ProjectCaptureRuntime | undefined,
) {
  const assertActive = () => {
    if (
      signal.aborted ||
      !runtime ||
      runtime.accountId !== scope.accountId ||
      runtime.apiUrl !== scope.apiUrl
    )
      throw new RetryProjectCapture();
    runtime.assertActive();
  };
  assertActive();
  if (capture.saveMode !== 'local' || projectInputNeedsPlanning(capture.text))
    throw new Error(
      'This project request needs its original processing route.',
    );
  const plan = literalProjectPlan(capture.text, capture.organizationId);
  if (JSON.stringify(capture.plan) !== JSON.stringify(plan))
    throw new Error(
      'This project request needs its original processing route.',
    );
  const { project } = await saveCapturedProjectAction(
    runtime!.database,
    runtime!.userId,
    {
      kind: 'create_project',
      data: {
        id: capture.id,
        name: plan.name,
        isArchived: false,
        aiReviewDepth: 'light',
        description: plan.description ?? undefined,
        organizationId: plan.organizationId,
      },
    },
    assertActive,
  );
  assertActive();
  return project;
}
