import { codingActivitiesRouter } from './routes/codingActivities.js';
import dayPlanningRouter from './routes/dayPlanning.js';
import goalsRouter from './routes/goals.js';
import { createEarlyPreviewRouter } from './routes/earlyPreview.js';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { clerkMigrationMiddleware } from './lib/clerkMigration.js';
import { wakeTaskWorkersAfterWrite } from './lib/taskWorkers.js';
import { taskSyncUpload } from './lib/taskSync.js';
import { isAppError } from './lib/errors.js';
import { createRoomHandler } from './room/index.js';
import { createUpdateHandler } from './room/updates.js';
import { limitRelayFrames } from './room/limits.js';

// Router
import taskRouter from './routes/tasks.js';
import taskAgentRunRouter from './routes/taskAgentRuns.js';
import syncRouter from './routes/sync.js';
import taskActivityRouter from './routes/taskActivity.js';
import taskTrashRouter from './routes/taskTrash.js';
import taskOccurrenceRouter from './routes/taskOccurrences.js';
import reminderDeviceRouter from './routes/reminderDevices.js';
import taskReminderRouter from './routes/taskReminders.js';
import userRouter from './routes/users.js';
import accountDevicesRouter from './routes/accountDevices.js';
import hostReadControl, { hostWriteControl } from './routes/hostReadControl.js';
import pairedLanEnrollment from './routes/pairedLanEnrollment.js';
import { PAIRED_LAN_ENROLLMENT_PATH } from '@lucidity/shared/paired-lan-enrollment';
import { HOST_READ_CONTROL_PATH, HOST_WRITE_CONTROL_PATH } from '@lucidity/shared';
import repositoryRequestsRouter from './routes/repositoryRequests.js';
import accountRouter from './routes/account.js';
import projectRouter from './routes/projects.js';
import projectMemberRouter from './routes/projectMembers.js';
import milestoneRouter from './routes/milestones.js';
import apiKeyRouter from './routes/apiKey.js';
import { createComputerPairingRouter } from './routes/computerPairing.js';
import { computerSetupRouter } from './routes/computerSetup.js';
import computerApprovalRouter from './routes/computerApproval.js';
import publicInformationRouter from './routes/publicInformation.js';
import commentRouter from './routes/comments.js';
import timeSessionRouter from './routes/timeSessions.js';
import { taskQueryRouter, searchRouter } from './routes/taskQueries.js';
import publicRouter from './routes/public.js';
import inviteLandingRouter from './routes/inviteLanding.js';
import joinLandingRouter from './routes/joinLanding.js';
import taskShareLandingRouter from './routes/taskShareLanding.js';
import messagingSafetyRouter from './routes/messagingSafety.js';
import connectionRouter from './routes/connections.js';
import conversationRouter from './routes/conversations.js';
import lucidFollowupRouter from './routes/lucidFollowups.js';
import lucidInvocationRouter from './routes/lucidInvocations.js';
import { createRepositoryRoutingRouter } from './routes/repositoryRouting.js';
import journalRouter from './routes/journal.js';
import proposalRouter from './routes/proposals.js';
import organizationRouter from './routes/organizations.js';
import requestRouter from './routes/requests.js';
import notificationRouter from './routes/notifications.js';
import { receiverPath, webhookAutomationRouter, webhookReceiverRouter } from './routes/webhookAutomations.js';
import { createAutomationApprovalRouter } from './routes/automationApprovals.js';
import standupRouter from './routes/standup.js';
import dayPlanRouter from './routes/dayPlans.js';
import { createDayPlanDraftRouter } from './routes/dayPlanDrafts.js';
import githubRouter from './routes/github.js';
import cardStudioRouter from './routes/cardStudio.js';
import quickCaptureRouter from './routes/quickCapture.js';
import { captureReviewRouter, smartCaptureRouter } from './routes/smartCapture.js';
import { createWatchCaptureRouter } from './routes/watchCapture.js';
import { createCommandRouter } from './routes/commands.js';
import { createCommandEventRouter } from './routes/commandEvents.js';
import type { DecisionClient } from '@lucidity/decisions';

/**
 * Build the app without starting a server.
 *
 * Split out so tests can drive real routes through `app.request()` in-process —
 * no port, no listener, no flake. That matters more here than usual: the
 * authorization rules live in ~40 handlers that each have to remember to call
 * the seam, and a unit test of the policy function can't tell you whether they
 * do. All three leaks fixed in #264 were in exactly that gap.
 */
export function createApp(options: { commandClient?: DecisionClient; planningClient?: DecisionClient; repositoryClient?: DecisionClient } = {}) {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket, wss } = createNodeWebSocket({ app });
  limitRelayFrames(wss);

  // Request logging is noise in tests, where hundreds of requests run per file.
  if (process.env.NODE_ENV !== 'test') app.use('*', logger());
  app.use('*', cors());
  app.route('/', publicInformationRouter);
  // Account-specific responses must not survive a sign-out in HTTP caches.
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  });
  // Public setup pages bootstrap Clerk in the browser. Validating their cookies
  // here can turn an old/new instance cookie mismatch into a server error before
  // the sign-in UI has a chance to recover during the production cutover.
  app.use('/api/*', clerkMigrationMiddleware());
  app.use('/api/*', wakeTaskWorkersAfterWrite);
  app.use(`${receiverPath}/*`, wakeTaskWorkersAfterWrite);
  app.use('/api/*', taskSyncUpload);

  app.onError((err, c) => {
  if (isAppError(err)) {
    return c.json({ error: err.message, code: err.code }, err.statusCode);
  }

  console.error(err);
  return c.json({ error: 'Internal Server Error' }, 500);
});

// Lucid harness room (#255): one WebSocket both the phone and the daemon dial out
// to; bridges them by userId, relays frames without reading their content (TLS only, not end to end). Auth at the handshake.
  app.get('/api/room', createRoomHandler(upgradeWebSocket));
  app.get('/api/computer-updates', createUpdateHandler(upgradeWebSocket));

// Unauthenticated read-only access to public projects (anyone with the link).
  app.route('/api/public', publicRouter);

  // HTML, not JSON — the destination of an invitation email, which is opened by a
  // browser. Sits outside /api because it's a page, and it's the URL we print in mail.
  app.route('/invite', inviteLandingRouter);
  app.route('/join', joinLandingRouter);
  app.route('/task', taskShareLandingRouter);

  app.route('/api/auth/api-key', apiKeyRouter);
  app.route('/api/sync', syncRouter);
  app.route('/api/auth/computers', createComputerPairingRouter());
  app.route('/api/computer-setup', computerSetupRouter);
  app.route('/connect-computer', computerApprovalRouter);
  app.route('/early-preview', createEarlyPreviewRouter());
  app.route('/api/tasks', commentRouter); // :taskId/comments/* must be before /:id
  app.route('/api/tasks', taskActivityRouter);
  app.route('/api/tasks', timeSessionRouter); // :taskId/timer/*, :taskId/time-sessions/* before /:id
  app.route('/api/tasks', taskQueryRouter); // Must be before taskRouter so /today, /week match first
  app.route('/api/tasks', captureReviewRouter);
  app.route('/api/tasks', taskTrashRouter);
  app.route('/api/tasks', taskOccurrenceRouter);
  app.route('/api/tasks', taskReminderRouter);
  app.route('/api/tasks', taskRouter);
  app.route('/api/task-agent-runs', taskAgentRunRouter);
  app.route('/api/reminder-devices', reminderDeviceRouter);
  app.route('/api/users', userRouter);
  app.route('/api/account', accountRouter);
  app.route('/api/messaging-safety', messagingSafetyRouter);
  app.route('/api/connections', connectionRouter);
  app.route('/api/conversations', conversationRouter);
  app.route('/api/lucid', lucidInvocationRouter);
  app.route('/api/lucid/followups', lucidFollowupRouter);
  app.route('/api/repository-routing', createRepositoryRoutingRouter({ client: options.repositoryClient }));
  app.route('/api/journal', journalRouter);
  app.route('/api/proposals', proposalRouter);
  app.route('/api/requests', requestRouter);
  app.route('/api/devices', accountDevicesRouter);
  app.route(HOST_READ_CONTROL_PATH, hostReadControl);
  app.route(HOST_WRITE_CONTROL_PATH, hostWriteControl);
  app.route(PAIRED_LAN_ENROLLMENT_PATH, pairedLanEnrollment);
  app.route('/api/agent-requests', repositoryRequestsRouter);
  app.route('/api/notifications', notificationRouter);
  app.route('/api/webhook-automations', webhookAutomationRouter);
  app.route('/api/automation-approvals', createAutomationApprovalRouter());
  app.route(receiverPath, webhookReceiverRouter);
  app.route('/api/standup', standupRouter);
  app.route('/api/day-plans', dayPlanningRouter);
  app.route('/api/day-plans', createDayPlanDraftRouter({ client: options.planningClient }));
  app.route('/api/day-plans', dayPlanRouter);
  app.route('/api/github', githubRouter);
  app.route('/api/card-studio', cardStudioRouter);
  app.route('/api/goals', goalsRouter);
  app.route('/api/quick-capture', quickCaptureRouter);
  app.route('/api/smart-capture', smartCaptureRouter);
  app.route('/api/commands', createCommandRouter({ client: options.commandClient }));
  app.route('/api/command-events', createCommandEventRouter());
  app.route('/api/coding-activities', codingActivitiesRouter);
  app.route('/api/watch', createWatchCaptureRouter());
  app.route('/api/organizations', organizationRouter);
  app.route('/api/projects', projectMemberRouter); // :id/members/* before /:id
  app.route('/api/projects', projectRouter);
  app.route('/api/milestones', milestoneRouter);
  app.route('/api', searchRouter);

  return { app, injectWebSocket };
}
