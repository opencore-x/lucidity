#!/usr/bin/env node
import { accountUsage } from './providerAccounts/usage.js';
import { homedir } from 'node:os';
import { DiskWatch, diskFailure, formatSpace, freeDiskBytes, onDiskFailure } from './diskSpace.js';
import { decodeSession } from '@lucidity/runtime';
import { ProviderAccountStore } from './providerAccounts/store.js';
import { workspaceAccountRoutes } from './providerAccounts/workspaceRoutes.js';
import { ProviderAccountService, nativeAccountDriver } from './providerAccounts/service.js';
import { ClaudeTokenVault } from './providerAccounts/claudeToken.js';
import { createSecretStore } from './providerAccounts/secretStore.js';
import { AccountExecutor } from './providerAccounts/executor.js';
import { ModelCatalog } from './models/modelCatalog.js';
import { applyModelDefault, savedModelDefault } from './models/modelDefaults.js';
import { effectiveModelLoadouts } from './models/loadouts.js';
import { COMPUTER_PROTOCOL, latestInFamily, MODEL_LOADOUT_ROLES, slotsForRole, type ModelLoadoutRole } from '@lucidity/shared';
import { COMPUTER_INSTALLATION_PROOF_FILE, loadOrCreateDeviceProof } from '@lucidity/shared/device-proof-file';
import { AttachmentStore } from './attachments/store.js';
import { attachmentInUse, startAttachmentCleanup } from './attachments/cleanup.js';
import { AttachmentSessions } from './attachments/sessions.js';
import { RepositoryPolicy } from './coding/repositoryPolicy.js';
import { createCodeOrigin } from './coding/codeOrigin.js';
import { AgentMessages } from './coding/agentMessages.js';
import { RepositoryRequestWorker } from './coding/repositoryRequests.js';
import { TaskAgentRunner } from './coding/taskAgentRuns.js';
import { CodingProgressChecks } from './coding/progress.js';
import { VideoStore, videoToolsAvailable } from './video/store.js';
import { videoContext } from './video/context.js';
import { createHash as videoAccountHash } from 'node:crypto';
import { HealthAwareExecutor, ExecutionOwnership, OwnedExecutor, type AgentExecutor } from '@lucidity/runtime';
import { AgentControls } from './agentControls.js';
import { WorkspaceRegistry } from './coding/workspaceRegistry.js';
import { WorkspaceEditor } from './editor/service.js';
import { publishLocalEditor } from './editor/localEndpoint.js';
import { createPrivateRecall } from './recall/factory.js';
import { RuntimeStore } from './runtimeStore.js';
import { recallContext } from './recall/context.js';
import { codeRecallRepository } from './recall/query.js';
import { WorkspaceOverviews } from './coding/workspaceOverview.js';
import { join } from 'node:path';
import {
  ClaudeAgentExecutor,
  CodexExecutor,
  ProviderRouter,
  CLAUDE_AGENT_SDK_VERSION,
  CODEX_RUNTIME_VERSION,
  createLucidHarness,
  createApiClient,
} from '@lucidity/runtime';
import {
  loadConfig,
  normalizeProviderPatch,
  configView,
  writeConfigPatch,
  persistNormalizedConfig,
  patchNeedsRestart,
  applyPatchInMemory,
  chatAgentFromConfig,
  CONFIG_PATH,
  CONFIG_DIR,
  TURNS_DIR,
} from './config.js';
import { LaneQueue } from './queue.js';
import { WorkAdmission } from './updates/admission.js';
import { DevelopmentAdmission, developmentStartupNonce } from './updates/developmentAdmission.js';
import { ManagedDaemonLifecycle, watchManagedPairing } from './updates/managedLifecycle.js';
import { startDaemonHostReads } from './hostReads/lifecycle.js';
import { startDaemonHostWrites } from './hostWrites/host.js';
import { createDirectWriteDoor } from './room/directWriteDoor.js';
import { OfflineReadDenied } from './scopedReads.js';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { LucidRepositoryWorker } from './coding/lucidRouting.js';
import { computerId } from './room/computer.js';
import { startLucidInvocations } from './lucidInvocations.js';
import { repositoryId } from './automations/routing.js';
import { AutomationStore } from './automations/store.js';
import { AutomationService } from './automations/service.js';
import { createGrantCollector } from './automations/approval.js';
import { createComputerReader } from './automations/measure.js';
import { computerSignals } from './automations/triggers.js';
import { createDraftPr } from './automations/draftPr.js';
import { ConnectionHistory } from './connectionHistory.js';
import { createDeckDesigner } from './automations/designer.js';
import { createAgentAutomation } from './automations/agent.js';
import { importJobHistory } from './automations/history.js';
import { runJob } from './jobs/runner.js';
import { providerRoles, type MovedJobs } from './providerRoles.js';
import { createDeliverer, isDeliveryChannel } from './delivery/index.js';
import { createAttentionPublisher } from './attention.js';
import { createChatServer } from './chat/server.js';
import { addRepositories, scanRepositoryFolders } from './coding/addRepositories.js';
import { ensureChatToken } from './chat/token.js';
import { createVault } from './vault.js';
import { buildLucidityMcpConfig, buildCodingMcpConfig, buildInvocationMcpConfig } from './mcp/config.js';
import { startRoomClient, type RelayStatus } from './room/client.js';
import { SpeechService } from './speech/service.js';
import { FluidAudioEngine } from './speech/fluidAudio.js';
import { createSessionJournalSource } from './room/journalSource.js';
import { TurnLogStore } from './turnLog.js';
import { DaemonLease } from './daemonLease.js';
import { RecoveryExecutor, recoverProviderRuns } from './providerRecovery.js';
import { commandContext } from './coding/commandContext.js';
import { runCodeTurn } from './coding/runCodeTurn.js';
import { cloneRepo, cloneRepository } from './coding/cloneRepo.js';
import { listAllowlist } from './coding/discover.js';
import { resolveRepo } from './coding/repos.js';
import { watchBranches } from './coding/branchWatch.js';
import { mergedPrHead } from './coding/listPrs.js';
import { stampLogs } from './logTimestamps.js';

const KNOWN_JOBS = ['briefing', 'weekly-review', 'extraction'] as const;

/** How often the journal sweep runs. Four hours keeps a morning capture from waiting for
 *  tomorrow while staying well inside a day's worth of model calls. */
const EXTRACTION_INTERVAL_HOURS = 4;

/** The checkout the Fast AI review reads to make its proposals exact. */
const LUCIDITY_REPO = 'opencore/lucidity';

/** Delay between acking a restart-inducing `setConfig` and exiting, so the reply flushes
 *  to the phone before the socket drops (launchd then relaunches with the new config). */
const RESTART_ACK_FLUSH_MS = 250;

interface CliArgs {
  command?: string;
  runNow?: string;
  deliver?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--run-now') {
      args.runNow = argv[++i];
    } else if (arg?.startsWith('--run-now=')) {
      args.runNow = arg.slice('--run-now='.length);
    } else if (arg === '--deliver') {
      args.deliver = argv[++i];
    } else if (arg?.startsWith('--deliver=')) {
      args.deliver = arg.slice('--deliver='.length);
    } else if (arg && !arg.startsWith('-') && args.command === undefined) {
      args.command = arg;
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const managedLaunch = process.env['LUCIDITY_SUPERVISOR_TOKEN'] !== undefined;
  if (managedLaunch && process.argv.length > 2)
    throw new Error('Managed daemon does not accept CLI commands');
  const managedVersion = managedLaunch
    ? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string
    : undefined;
  const managed = managedLaunch ? new ManagedDaemonLifecycle(managedVersion!) : undefined;
  if (args.command === 'decisions') {
    const { runDecisionsCli } = await import('./decisions/cli.js');
    process.exitCode = await runDecisionsCli(process.argv.slice(3));
    return;
  }
  if (args.command === 'setup-design') {
    const { setupDesign } = await import('./automations/setup.js');
    await setupDesign(process.argv.slice(3));
    return;
  }
  if (args.command === 'setup-mcp') {
    const { runClientSetup } = await import('./mcp/clients.js');
    await runClientSetup(process.argv.slice(3));
    return;
  }
  if (args.command === 'skills') {
    const { runSkillsCli } = await import('./skills/install.js');
    runSkillsCli(process.argv.slice(3));
    return;
  }
  if (args.command === 'setup') {
    const { runSetup } = await import('./setup/server.js');
    if (!(await runSetup())) return;
    args.command = undefined;
  }

  // Service-management commands (manage the launchd agent; handled before config
  // so `status`/`uninstall` work even without a valid config).
  switch (args.command) {
    case 'install':
      (await import('./install.js')).installAgent();
      return;
    case 'uninstall':
      (await import('./install.js')).uninstallAgent();
      return;
    case 'status':
      (await import('./install.js')).agentStatus();
      return;
  }

  const config = loadConfig();
  if (args.command === 'automations') {
    const { runAutomationsCli } = await import('./automations/cli.js');
    await runAutomationsCli(config, process.argv.slice(3));
    return;
  }
  if (args.command === 'repo-folders') {
    const { runRepoFoldersCli } = await import('./coding/lucidityFolder.js');
    process.exitCode = await runRepoFoldersCli(config);
    return;
  }

  // Interactive chat: a thin CLI client of the running daemon's chat server.
  if (args.command === 'chat') {
    const { runChatCli } = await import('./chat/client.js');
    await runChatCli(config);
    return;
  }
  if (args.command !== undefined) {
    console.error(
      `Unknown command "${args.command}". Known: install, uninstall, status, chat, automations, repo-folders, decisions, skills. ` +
        `(Use --run-now <job> to run a job once.)`,
    );
    process.exit(1);
  }

  stampLogs();

  // The executor default is the Coding pair — the capable model. Every real-time turn
  // (ask/voice) passes the Chat pair explicitly, and coding turns pass the Coding pair
  // explicitly; this default catches only the batch jobs (briefing/weekly/attention),
  // which want depth, not speed. So nothing ever silently falls back to the fast model.
  const lease = args.runNow === undefined ? new DaemonLease(CONFIG_DIR) : undefined;
  process.once('exit', () => lease?.close());
  // Run both version checks alongside store and account initialization.
  const videoSupport = lease ? videoToolsAvailable() : false;
  const ownership = new ExecutionOwnership();
  const turnLogs = args.runNow === undefined ? new TurnLogStore() : undefined;
  const sessionOptions = (provider: 'claude' | 'codex') => ({
    sessionRetention: config.sessionRetention?.[provider],
    onSessionEvent: (event: import('@lucidity/runtime').SessionEvent) =>
      console.info('[provider-session]', JSON.stringify({ provider, ...event })),
  });
  const accountStore = new ProviderAccountStore(join(CONFIG_DIR, 'provider-accounts'), { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME });
  const claudeToken = new ClaudeTokenVault(createSecretStore(CONFIG_DIR), (id, token) => { if (id === 'current') config.oauthToken = token; });
  await claudeToken.load(accountStore.view().accounts.filter(a => a.provider === 'claude').map(a => a.id)).catch(error => console.warn('[daemon] could not read the stored Claude token:', error instanceof Error ? error.message : error));
  const accountService = new ProviderAccountService(accountStore, nativeAccountDriver(() => config.oauthToken), (provider, id) => providers[provider].reset(id), claudeToken);
  const modelCatalog = new ModelCatalog({ file: join(CONFIG_DIR, 'model-catalog.json'),
    runtimeVersions: { claude: CLAUDE_AGENT_SDK_VERSION },
    onError: (key, error) => console.warn('[models]', key, error instanceof Error ? error.message : error) });
  const accountExecutor = (provider: 'claude' | 'codex'): AccountExecutor => new AccountExecutor(provider, accountStore,
    id => new HealthAwareExecutor(new OwnedExecutor(new RecoveryExecutor(
      provider === 'claude' ? new ClaudeAgentExecutor({ ...sessionOptions(provider), ...(id === 'current' ? { oauthToken: config.oauthToken } : { configDirectory: accountStore.directory(provider, id), oauthToken: claudeToken.get(id) }) })
        : new CodexExecutor({ ...sessionOptions(provider), ...(id === 'current' ? {} : { home: accountStore.directory(provider, id) }) }),
      provider, turnLogs?.runtime), provider, ownership)),
    (id, signal) => accountService.verify(provider, id, signal), id => accountService.signingIn(provider, id), { cache: modelCatalog,
      decorate: models => applyModelDefault(provider, models, savedModelDefault(config, provider)) });
  const providers = { claude: accountExecutor('claude'), codex: accountExecutor('codex') };
  for (const provider of Object.values(providers)) provider.warmModels();
  const controls = new AgentControls(Object.values(providers), event =>
    console.info('[steering]', JSON.stringify(event)));
  const movedJobs: MovedJobs = new Map();
  const roleExecutor = (role: ModelLoadoutRole) => {
    const slots = () => slotsForRole(effectiveModelLoadouts(config), role);
    return new ProviderRouter(providers, () => {
      const first = slots()[0]!;
      return { provider: first.provider, model: first.selection === 'model' ? first.model : undefined, effort: first.effort };
    }, {
      loadout: slots,
      onFallback: move => {
        if (move) movedJobs.set(role, { ...move, at: new Date().toISOString() });
        else movedJobs.delete(role);
      },
    });
  };
  const executor = roleExecutor('code');
  const chatExecutor = roleExecutor('chat');
  const voiceExecutor = roleExecutor('voice');
  const planningExecutor = roleExecutor('day-plan');
  const briefingExecutor = roleExecutor('briefing');
  const scheduledExecutors = new Map(Object.keys(MODEL_LOADOUT_ROLES).map(role => [role,
    role === 'briefing' ? briefingExecutor : role === 'voice' ? voiceExecutor
      : role === 'day-plan' ? planningExecutor : roleExecutor(role as ModelLoadoutRole)]));
  const jobExecutor = (job: string, signal?: AbortSignal): AgentExecutor => {
    const engine = scheduledExecutors.get(job) ?? executor;
    const bounded: AgentExecutor = Object.create(engine);
    bounded.run = input => engine.run({
      ...input,
      // A resumed workflow may carry the old single-model settings in its checkpoint.
      ...(job === 'briefing' || job === 'weekly-review' ? { model: undefined, effort: undefined, provider: undefined } : {}),
      ...(job === 'extraction' ? { modelPreferences: undefined } : {}),
      ...(signal ? { signal } : {}),
    });
    return bounded;
  };
  const queue = new LaneQueue();

  // Chat/ask tool dial (GitHub #98): when the user opts a capability in, wire the
  // scoped Lucidity MCP server into both chat surfaces. Undefined = read-only.
  const mcp = buildLucidityMcpConfig(config);
  const codingMcp = buildCodingMcpConfig(config);

  // Puny God (task #330): when agentMode is on, the interactive chat gets real Bash +
  // file edits under `shellCwd`. Undefined = the caged, tool-less default. Baked once
  // here like `mcp` (restart-wired); the cron jobs never see it, so they stay tool-less.
  const chatAgent = chatAgentFromConfig(config);

  // Delivery channel: --deliver overrides config.delivery.
  const channel = args.deliver ?? config.delivery;
  if (!isDeliveryChannel(channel)) {
    console.error(
      `Unknown delivery channel "${channel}". Known: macos, stdout.`,
    );
    process.exit(1);
  }
  const deliverer = createDeliverer(channel);

  // The phone's attention board (#320). Constructed here so jobs can be wired against it now, and
  // handed the room's sender further down once the socket exists — see createAttentionPublisher.
  const attention = createAttentionPublisher();

  // One-shot mode: run a job once and exit.
  if (args.runNow !== undefined) {
    const memoryStore = new RuntimeStore(join(TURNS_DIR, 'runtime.sqlite'));
    const recall = createPrivateRecall(config, memoryStore);
    try {
      const jobName = args.runNow;
      if (jobName === 'briefing') {
        const { runBriefing } = await import('./jobs/briefing.js');
        await runJob('briefing', queue, () =>
          runBriefing(config, executor, deliverer, attention, undefined, () => recall.memoryContext(), query => recallContext(recall, query)),
        );
      } else if (jobName === 'weekly-review') {
        const { runWeeklyReview } = await import('./jobs/weeklyReview.js');
        await runJob('weekly-review', queue, () =>
          runWeeklyReview(config, executor, deliverer, () => recall.memoryContext()),
        );
      } else if (jobName === 'extraction') {
        const { runExtraction } = await import('./jobs/extraction.js');
        await runJob('extraction', queue, () => runExtraction(config, executor));
      } else {
        console.error(
          `Unknown job "${jobName}". Known jobs: ${KNOWN_JOBS.join(', ')}.`,
        );
        process.exit(1);
      }
    } finally {
      memoryStore.close();
      accountService.dispose();
      await Promise.all(Object.values(providers).map((provider) => provider.dispose()));
    }
    return;
  }

  // Self-heal an upgraded install's config file: if it's still on the old single-model
  // schema (or predates the split), rewrite it to the two-model schema we just migrated in
  // memory, so the file matches what the daemon runs and the user never hand-edits it. Runs
  // only in the long-lived service (not the cron one-shot) to avoid two processes writing at
  // once; idempotent, so it writes at most once per upgrade.
  if (persistNormalizedConfig(config)) {
    console.error(
      '[config] normalized model settings and automatic provider fallback.',
    );
  }

  if (!turnLogs) throw new Error('Daemon storage is unavailable.');
  const admission = managed?.admission ?? new WorkAdmission();
  const development = managed ? undefined : new DevelopmentAdmission(admission, await developmentStartupNonce(CONFIG_DIR));
  await recoverProviderRuns(turnLogs, providers);
  turnLogs.runtime.set('supervisor', 'current', lease!.owner);
  const roomController = new AbortController();
  const repositoryPolicy = new RepositoryPolicy(accountStore);
  const progressChecks = new CodingProgressChecks((input) => admission.run(() => chatExecutor.run(input)));
  const accountHash = videoAccountHash('sha256').update(config.apiUrl + '\n' + config.apiKey).digest('hex');
  const pairedComputerId = computerId();
  const workspaces = new WorkspaceRegistry(turnLogs.runtime, () => listAllowlist(config), undefined,
    new WorkspaceOverviews(turnLogs.runtime), { computerId: pairedComputerId, accountKey: accountHash });
  const codeOrigin = createCodeOrigin({ accounts: accountStore, policy: repositoryPolicy,
    workspaces, runtime: turnLogs.runtime, repos: () => listAllowlist(config),
    defaultProvider: () => effectiveModelLoadouts(config).code[0]!.provider });
  const recall = createPrivateRecall(config, turnLogs.runtime, workspaces, computerId());
  const editor = new WorkspaceEditor({ directory: join(CONFIG_DIR, 'editor'), registry: workspaces,
    store: turnLogs.runtime, lanes: queue, admission, allowInPlace: () => config.allowInPlace });
  turnLogs.prune();
  const automationStore = new AutomationStore(join(CONFIG_DIR, 'automations'), turnLogs.runtime);
  const designer = createDeckDesigner({
    policy: repositoryPolicy,
    config,
    directory: CONFIG_DIR,
    store: automationStore,
    providers,
  });
  const connectionHistory = new ConnectionHistory(turnLogs.runtime);
  connectionHistory.start();
  const agentAutomation = createAgentAutomation({
    computer: createComputerReader({
      history: connectionHistory,
      openRuns: () => turnLogs.runtime.openRuns(),
      version: managedVersion ?? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
    }),
    actions: {
      api: createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
      notesPath: config.notesPath,
      draftPr: createDraftPr((id) => {
        const repo = resolveRepo(id, listAllowlist(config));
        if (!repo) throw new Error('That repository is not available on this computer.');
        return repo.root;
      }),
    },
    policy: repositoryPolicy,
    config,
    directory: CONFIG_DIR,
    store: automationStore,
    providers,
  });
  const automationZone = config.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const automations = new AutomationService({
    admission,
    signals: computerSignals({
      history: connectionHistory,
      api: createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
      timezone: automationZone,
    }),
    validatePlan: (plan) => {
      for (const action of plan.actions ?? []) {
        if (action.kind === 'draft-pr' && !resolveRepo(String(action.repoId), listAllowlist(config)))
          throw new Error('Choose a repository on this computer for the draft PR.');
        if ((action.kind === 'add-note' || action.kind === 'draft-email') && !config.notesPath)
          throw new Error('Set a notes folder on this computer before adding notes or email drafts.');
      }
      if (plan.chat && !resolveRepo(plan.chat.repoId, listAllowlist(config)))
        throw new Error('Choose a chat from a repository on this computer.');
    },
    postChat: (chat, post) => workspaces.postAutomation(chat, post),
    onTurnEnd: (listener) => turnLogs.runtime.subscribeTerminal(listener),
    collectGrant: createGrantCollector(config),
    computerName: config.machineName,
    supportedSources: agentAutomation.supportedSources,
    validateInput: (input) => {
      if (input.workflow === 'agent') agentAutomation.validateInput(input);
      else {
        if (input.repoId) designer.validateRepo(input.repoId);
        if (!designer.connections().figma)
          throw new Error(
            'Connect Figma on this computer before enabling scheduled design runs.',
          );
      }
    },
    store: automationStore,
    resumable: (job) => job.id === 'builtin:briefing',
    validateRepo: designer.validateRepo,
    repositoryOrigin: input => {
      const id = repositoryId(input);
      return id ? repositoryPolicy.origin(resolveRepo(id, listAllowlist(config))?.root) : undefined;
    },
    saveGuidance: designer.saveGuidance,
    connections: designer.connections,
    scheduledWork: () => config.scheduledWork !== false,
    logger: (message) => {
      console.error(message);
      diskFailure(message);
    },
    execute: async (job, run, signal) => {
      if (job.kind === 'agent') return agentAutomation.execute(run, signal);
      if (job.kind === 'deck-designer')
        return designer.execute(job, run, signal);
      // Built-ins retain their existing delivery and JSONL history alongside the reviewable run.
      const bounded = jobExecutor(job.id.replace('builtin:', ''), signal);
      let result: import('./jobs/runner.js').JobResult | undefined;
      await runJob(job.id.replace('builtin:', ''), queue, async () => {
        if (job.id === 'builtin:briefing') {
          const { runBriefing } = await import('./jobs/briefing.js');
          const { SavedWorkflow } = await import('./automations/workflow.js');
          result = await runBriefing(config, bounded, deliverer, attention, new SavedWorkflow(automationStore, run.id, signal),
            () => recall.memoryContext(), query => recallContext(recall, query));
        } else if (job.id === 'builtin:weekly-review') {
          const { runWeeklyReview } = await import('./jobs/weeklyReview.js');
          result = await runWeeklyReview(config, bounded, deliverer, () => recall.memoryContext());
        } else if (job.id === 'builtin:goals') {
          const { runGoalTracking } = await import('./jobs/goals.js');
          const { createGoalNotes } = await import('./goals/notes.js');
          // Goals composes this run's signal with each draft's cancellation signal.
          result = await runGoalTracking({
            api: createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
            executor: jobExecutor('goals'),
            notes: createGoalNotes(config.notesPath),
            signal,
          });
        } else if (job.id === 'builtin:extraction') {
          const { runExtraction } = await import('./jobs/extraction.js');
          result = await runExtraction(config, bounded);
        } else if (job.id === 'builtin:voice-review') {
          const { fileState, runVoiceReview } = await import('./jobs/voiceReview.js');
          result = await runVoiceReview({
            api: createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
            executor: bounded,
            state: fileState(join(CONFIG_DIR, 'voice-review.json')),
          });
        } else if (job.id === 'builtin:fastmode-review') {
          const { fileState, runFastModeReview } = await import('./jobs/fastModeReview.js');
          result = await runFastModeReview({
            api: createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
            executor: bounded,
            // Read to make each proposal exact; the review never writes to it.
            repoRoot: resolveRepo(LUCIDITY_REPO, listAllowlist(config))?.root ?? null,
            state: fileState(join(CONFIG_DIR, 'fastmode-review.json')),
            computerId: computerId(),
          });
        } else if (job.id === 'builtin:prune') {
          turnLogs.prune();
          result = { text: 'Expired conversation recovery logs removed.' };
        } else if (job.id === 'builtin:procurement') {
          const { sweepStaleRequests } = await import('./sweepStale.js');
          await sweepStaleRequests(config.apiKey);
          result = { text: 'Checked procurement requests for stale activity.' };
        } else throw new Error('Unknown built-in automation');
        return result;
      });
      return {
        status: 'completed',
        summary: result!.text,
        costUsd: result!.costUsd,
        sessionId: result!.sessionId,
      };
    },
  });
  const timezone =
    config.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const daily = (time: string) => ({
    frequency: 'daily' as const,
    time: time.padStart(5, '0'),
    timezone,
    dayOfWeek: 0,
    everyHours: 4,
  });
  automations.registerBuiltin(
    'builtin:briefing',
    'Daily briefing',
    daily(config.briefingTime),
  );
  automations.registerBuiltin(
    'builtin:weekly-review',
    'Weekly review',
    {
      ...daily(config.weeklyReviewTime),
      frequency: 'weekly',
      dayOfWeek: config.weeklyReviewDay,
    },
    config.weeklyReview,
  );
  automations.registerBuiltin('builtin:goals', 'Goals', {
    ...daily('00:00'), frequency: 'interval', everyHours: 1,
  });
  automations.registerBuiltin('builtin:extraction', 'Journal extraction', {
    ...daily('00:00'),
    frequency: 'interval',
    everyHours: EXTRACTION_INTERVAL_HOURS,
  });
  // Rewords tasks made by voice in Fast AI against what was actually said.
  automations.registerBuiltin('builtin:voice-review', 'Voice task review', {
    ...daily('00:00'),
    frequency: 'interval',
    everyHours: 4,
  });
  // Files what Fast AI should read better as Lucidity tasks. Checks every two hours; a check with
  // too little new to learn from costs one API call and no model run.
  automations.registerBuiltin('builtin:fastmode-review', 'Fast AI review', {
    ...daily('00:00'),
    frequency: 'interval',
    everyHours: 2,
  });
  automations.registerBuiltin(
    'builtin:prune',
    'Recovery log cleanup',
    daily('03:30'),
  );
  automations.registerBuiltin(
    'builtin:procurement',
    'Procurement reminders',
    daily('09:30'),
  );
  importJobHistory(automationStore, join(CONFIG_DIR, 'runs'));
  const videos = new VideoStore(join(CONFIG_DIR, 'videos', accountHash), {
    available: await videoSupport,
    inUse: id => attachmentInUse(turnLogs.runtime, id),
  });
  if (!managed && !development?.startupPaused) admission.resume();
  automations.start();

  // Interactive chat server (lite local gateway): loopback + token auth.
  const lucidInvocations = startLucidInvocations({
    admission,
    account: () => ({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
    mcp: (account, directory) => buildInvocationMcpConfig({ ...config, ...account }, directory),
    executor: chatExecutor, store: turnLogs.runtime, signal: roomController.signal,
    coding: new LucidRepositoryWorker({ policy: repositoryPolicy, admission, store: turnLogs.runtime, workspaces, repos: () => listAllowlist(config),
      computerId: computerId(), executor, queue, signal: roomController.signal, mcp: buildCodingMcpConfig(config, CONFIG_DIR, false),
      onApproval: (id, approval, signal, send) => controls.request(id, approval, signal, send),
    }),
  });
  const agents = new AgentMessages({ store: turnLogs.runtime, workspaces,
    account: () => recall.binding(),
    budgetMs: config.agentExchangeBudgetMs,
    identity: () => createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey })
      .request<import('@lucidity/shared').ParticipantIdentity>('/api/users/me', { signal: AbortSignal.timeout(5000), redirect: 'error' }),
    allowInPlace: () => config.allowInPlace,
    enqueue: request => roomClient.enqueueCode(request),
    steer: (id, joining) => roomClient.steerQueued(id, joining),
    batch: id => roomClient.batchQueued(id),
    waiting: scope => roomClient.waitingIn(scope),
    cancel: id => roomClient.cancelQueued(id),
    stopActive: (id, attribution) => roomClient.stopActiveAgentTurn(id, attribution),
    routing: {
      active: () => repositoryPolicy.active(),
      transfer: (source, target, initial) => {
        if (!repositoryPolicy.active()) return undefined;
        const from = workspaces.resume({ ...source, id: '', prompt: '' });
        const to = workspaces.resume({ ...target, id: '', prompt: '' });
        return repositoryPolicy.transfer({ path: source.path, resume: from },
          { path: target.path, resume: to, provider: initial?.provider });
      },
    },
    models: async (provider, cwd) => {
      const models = await providers[provider].models({ userPrompt: '', cwd });
      const health = providers[provider].health();
      if (!health.accountScoped && (health.auth === 'login_required' || health.allowance === 'exhausted'))
        throw new Error(`The ${provider} provider is unavailable. Check its sign-in and usage allowance.`);
      return models;
    },
    executionSettings: (target, initial) => {
      const request = { ...target, id: '', prompt: '', provider: initial?.provider };
      const resume = workspaces.resume(request);
      const settings = executor.executionSettings({ userPrompt: '', cwd: target.path, resume, provider: initial?.provider,
        modelPreferences: workspaces.modelPreferences({ ...request, resume }, effectiveModelLoadouts(config).code[0]!.provider) });
      // "default" and "auto" mean the user's default, so a dispatch record names what they resolve to.
      const session = resume ? decodeSession(resume) : undefined;
      const selected = accountStore.selection(settings.provider, accountStore.repository(target.path), session && (session.accountId ?? 'current'));
      const cached = modelCatalog.snapshot(modelCatalog.key(settings.provider, selected.account.id));
      const first = effectiveModelLoadouts(config).code[0]!;
      if (!resume && !initial?.provider && settings.provenance.model === 'role-default' && first.selection === 'family') {
        const model = cached && latestInFamily(cached.models, first.model);
        return { ...settings, model: model?.resolvedId ?? model?.id ?? null };
      }
      const chosen = cached && applyModelDefault(settings.provider, cached.models, savedModelDefault(config, settings.provider)).find(model => model.isDefault && model.defaultSource);
      if (!chosen) return settings;
      const automaticModel = !settings.model || settings.model === 'default', automaticEffort = !settings.effort || settings.effort === 'auto';
      return { ...settings, ...(automaticModel ? { model: chosen.id } : {}), ...(automaticEffort && chosen.defaultEffort ? { effort: chosen.defaultEffort } : {}),
        provenance: { ...settings.provenance, ...(automaticModel ? { model: 'user-default' } : {}), ...(automaticEffort && chosen.defaultEffort ? { effort: 'user-default' } : {}) } };
    },
  });
  const repositoryRequests = new RepositoryRequestWorker({ account: () => ({ apiUrl: config.apiUrl, apiKey: config.apiKey }),
    computerId: computerId(), store: turnLogs.runtime, workspaces, allowInPlace: () => config.allowInPlace,
    enqueue: request => roomClient.enqueueCode(request), signal: roomController.signal });
  const taskAgentRunner = new TaskAgentRunner({
    account: () => ({ apiUrl: config.apiUrl, apiKey: config.apiKey }), computerId: computerId(),
    store: turnLogs.runtime, workspaces, enabled: () => config.scheduledWork !== false && admission.accepting,
    enqueue: request => roomClient.enqueueCode(request), signal: roomController.signal,
  });
  // One durable store per account for everything attached in chat: uploads from any device,
  // files agents deliver and adopted video clips. Content stays until someone deletes it.
  const retainedRequest = (id: string) => !!turnLogs.runtime.command(id) || turnLogs.read(id).exists;
  const attachments = new AttachmentStore(join(CONFIG_DIR, 'attachments', accountHash), { retained: retainedRequest });
  const attachmentSessions = new AttachmentSessions();
  // Rebinding must succeed before either incoming uploads or the timer can sweep.
  await attachments.reconcile(turnLogs.runtime.attachmentBindings());
  const attachmentRoots = [...config.repos.map((repo) => repo.path), ...config.repoRoots, join(CONFIG_DIR, 'worktrees')];
  let initialized = false;
  let relayStatus: RelayStatus = 'initializing';
  const chatServer = createChatServer({
    relayStatus: () => initialized ? relayStatus : 'initializing',
    developmentMaintenance: development,
    attachments: { store: attachments, computerId: computerId(), roots: attachmentRoots, retained: retainedRequest,
      account: accountHash, sessions: attachmentSessions },
    agents,
    checkpoint: { store: turnLogs.runtime, editor },
    memoryContext: query => recall.memoryContext(query),
    recall,
    recallContext: query => recallContext(recall, query),
    admission,
    signal: roomController.signal,
    config,
    executor: chatExecutor,
    token: ensureChatToken(),
    queue,
    mcp,
    chatAgent,
    automations,
    workspaces,
    editor: { computerId: computerId(), read: command => editor.command(command),
      addRepositories: input => addRepositories(config, CONFIG_PATH, input),
      scanRepositoryFolders: async input => {
        const result = await scanRepositoryFolders(config, CONFIG_PATH, input);
        if (result.length) {
          for (const repo of result) if (!attachmentRoots.includes(repo.path)) attachmentRoots.push(repo.path);
          void roomClient.pushRepos().catch(() => {});
        }
        return result;
      } },
  });
  publishLocalEditor(chatServer, CONFIG_DIR, computerId());
  const chatListening = once(chatServer, 'listening');
  chatServer.listen(config.chatPort, '127.0.0.1');

  // Room client (free path): dial the hosted relay so the phone can reach Lucid,
  // serving ask/briefing/journal through the shared harness. Best-effort — it
  // reconnects on its own and never takes the daemon down.
  const vault = createVault(config.vaultPath);
  const harness = createLucidHarness({
    executor,
    chatExecutor,
    voiceExecutor,
    planningExecutor,
    planningEffort: null,
    briefingExecutor,
    persona: vault.readPersona(),
    journalSource: createSessionJournalSource(
      join(config.vaultPath, 'sessions'),
    ),
    mcp,
    capabilities: {
      tasks: config.capabilities.tasks,
      memory: config.capabilities.memory,
      automations: config.capabilities.automations,
    },
    agent: chatAgent,
  });
  const speech = new SpeechService(
    [new FluidAudioEngine()],
    () => config.sttModel,
  );
  const speechConfigView = () => ({
    ...configView(config),
    providerRoles: providerRoles(effectiveModelLoadouts(config), movedJobs),
    speech: speech.view(),
  });
  const installationProof = loadOrCreateDeviceProof(join(CONFIG_DIR, COMPUTER_INSTALLATION_PROOF_FILE));
  const conversations = {
    list: () => workspaces.offlineConversations(config.allowInPlace),
    find: (target: { repoId: string; workerId?: string }) => workspaces.offlineConversation(target, config.allowInPlace),
  };
  const hostReadError = () => console.warn('[host-reads] The private read endpoint or enrollment could not be maintained.');
  const hostReads = await startDaemonHostReads({
    enabled: process.env.LUCIDITY_DAEMON_HOST_READS === '1',
    root: CONFIG_DIR,
    installed: managedVersion ? { apiKey: config.apiKey, apiUrl: config.apiUrl, computerId: pairedComputerId,
      version: managedVersion, protocol: COMPUTER_PROTOCOL, installationProof } : undefined,
    sources: {
      config: speechConfigView,
      history: scope => {
        if (!scope.workerId && !config.allowInPlace) throw new OfflineReadDenied();
        return workspaces.readScopedHistory(scope);
      },
      conversations,
    },
    signal: managed?.shutdownSignal ?? roomController.signal,
    onError: hostReadError,
  }).catch(() => { hostReadError(); return undefined; });
  const hostWriteError = () => console.warn('[host-writes] The private write endpoint or enrollment could not be maintained.');
  const codeController = process.env.LUCIDITY_RELAY_CODE_CONTROLLER === '1';
  const sameMacWrites = process.env.LUCIDITY_DAEMON_HOST_WRITES === '1';
  const wifiWrites = process.env.LUCIDITY_DAEMON_PAIRED_LAN === '1' &&
    process.env.LUCIDITY_DAEMON_PAIRED_LAN_WRITES === '1';
  // Sends that skip the relay all pass one door, which follows the relay's controller and so needs
  // its observation switched on too. Every transport that writes adds its switch to this condition.
  const directWrites = codeController && (sameMacWrites || wifiWrites)
    ? createDirectWriteDoor({ accepting: () => admission.accepting, inPlace: () => config.allowInPlace }) : undefined;
  const hostWrites = directWrites && await startDaemonHostWrites({
    enabled: sameMacWrites,
    door: directWrites,
    turnLogs: turnLogs!,
    root: CONFIG_DIR,
    installed: managedVersion ? { apiKey: config.apiKey, apiUrl: config.apiUrl, computerId: pairedComputerId,
      version: managedVersion, protocol: COMPUTER_PROTOCOL, installationProof } : undefined,
    signal: managed?.shutdownSignal ?? roomController.signal,
    onError: hostWriteError,
  }).catch(() => { hostWriteError(); return undefined; });
  const pairedLanError = () => console.warn('[paired-lan] The local network host could not be maintained.');
  // Loaded on demand: its certificate library slows startup and patches the global Reflect.
  const pairedLan = process.env.LUCIDITY_DAEMON_PAIRED_LAN !== '1' ? undefined
    : await import('./pairedLan/owner.js').then(({ startPairedLanOwner }) => startPairedLanOwner({
    enabled: true,
    root: CONFIG_DIR,
    installed: managedVersion ? { apiKey: config.apiKey, apiUrl: config.apiUrl, computerId: pairedComputerId,
      version: managedVersion, protocol: COMPUTER_PROTOCOL, installationProof } : undefined,
    sources: { config: speechConfigView, history: scope => workspaces.readScopedHistory(scope) },
    allowInPlace: () => config.allowInPlace,
    conversations: process.env.LUCIDITY_DAEMON_PAIRED_LAN_ALL_CONVERSATIONS === '1' ? conversations : undefined,
    writes: wifiWrites ? directWrites : undefined,
    signal: managed?.shutdownSignal ?? roomController.signal,
    onError: pairedLanError,
  })).catch(() => { pairedLanError(); return undefined; });
  const attachmentCleanup = startAttachmentCleanup({ attachments, videos });
  const roomClient = startRoomClient({
    ...(codeController ? { verifiedCodeController: directWrites
      ? { authority: directWrites.authority, retainHolder: true } : {} } : {}),
    computerId: pairedComputerId,
    installationProof,
    modelLoadouts: true,
    workspaceIO: (command) => editor.command(command),
    memoryContext: query => recall.memoryContext(query),
    recallService: recall,
    recall: query => recallContext(recall, query),
    admission,
    updateReadiness: { managed: !!managed,
      observed: () => connectionHistory.relayObserved(),
      status: state => {
        relayStatus = state;
        if (state === 'authentication' || state === 'compatibility') {
          hostReads?.relayDenied();
          hostWrites?.relayDenied();
          pairedLan?.relayDenied();
        }
      },
      version: managedVersion ?? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
      changed: (ready, capabilities, closeCode) => {
        if (ready) connectionHistory.up();
        else connectionHistory.down(closeCode);
        managed?.relayChanged(ready, capabilities);
        development?.relayChanged(ready);
        hostReads?.setRelayAvailable(ready);
        hostWrites?.setRelayAvailable(ready);
        pairedLan?.setRelayAvailable(ready);
      } },
    videos,
    attachments,
    attachmentSessions,
    // Ask gets file tools only with the chat agent; without it, documents are refused before acceptance.
    askAttachments: { enabled: !!chatAgent, context: ids => attachments.context(ids), videoContext: (ids, signal) => videoContext(videos, ids, speech, signal) },
    speech,
    config,
    automations,
    harness,
    controls,
    steerLinkedReply: (id, prompt, images, controlId) =>
      agents.steerLinkedReply(id, prompt, text => controls.steer(id, text, images, controlId)),
    models: (provider, context, sessionId) => {
      const session = sessionId ? decodeSession(sessionId) : undefined;
      return providers[provider].models({ userPrompt: '', ...commandContext(context, config),
        ...(session?.provider === provider ? { accountId: session.accountId ?? 'current' } : {}) });
    },
    usage: (provider) => providers[provider].usage(),
    accountUsage: query => accountUsage({
      store: accountStore, workspaces, driver: nativeAccountDriver(),
      signingIn: (provider, id) => accountService.signingIn(provider, id),
      tokenOnly: id => !!(id === 'current' ? config.oauthToken : claudeToken.get(id)),
      read: (provider, accountId, verifyCodex) => providers[provider].usage({ accountId, verifyCodex }),
    }, query),
    mcpStatus: (provider, context) => providers[provider].mcpStatus({
      ...commandContext(context, config), mcp: context ? codingMcp : mcp,
    }),
    commands: async (provider, context) => {
      const commands = await providers[provider].commands({
        ...commandContext(context, config), mcp: context ? codingMcp : mcp,
      });
      return context ? [...commands.filter((command) => command.name !== 'review'), {
        name: 'review', description: 'Read-only review without a workspace checkpoint', argumentHint: '[instructions]', acceptsArguments: true, startsConversation: true,
      }] : commands;
    },
    providerAccounts: command => accountService.command(command, scopes =>
      workspaceAccountRoutes(scopes, accountStore, workspaces, listAllowlist(config))),
    providerHealth: () => ({
      claude: providers.claude.health(),
      codex: providers.codex.health(),
    }),
    onProviderHealth: (changed) => {
      const off = Object.values(providers).map((provider) =>
        provider.subscribe(changed),
      );
      return () => off.forEach((unsubscribe) => unsubscribe());
    },
    vault,
    signal: roomController.signal,
    turnLogs,
    workspaces,
    attention,
    // The same lane queue the scheduler and local chat use, so a phone turn can't run a second
    // `claude` on a session that a briefing (or another device) already has open.
    queue,
    // Evaluate repository setup per turn so a first folder scan can enable coding live.
    progressChecks,
    skipStoppedCode: request => !!agents.skipStoppedExecution(request),
    // Only Claude keeps a turn open for background jobs.
    turnSettings: request => JSON.stringify([workspaces.modelPreferences({ ...request, resume: undefined, provider: 'claude' }, 'claude'),
      effectiveModelLoadouts(config).code]),
    codeOrigin: (request, phase) => {
      agents.checkRouting(request);
      return codeOrigin(request, phase);
    },
    codeHandler: async (request, ctx) => {
      if (!config.repos.length && !config.repoRoots.length) {
        ctx.send({ type: 'error', requestId: request.id, message: 'Coding is not enabled on this daemon yet.' });
        return;
      }
      const code = { ...request, kind: 'code' as const };
      const origin = codeOrigin(code);
      const queued = turnLogs.runtime.get<{ origin?: string }>('queue', request.id);
      if (origin && (!queued || queued.origin === origin))
        turnLogs.runtime.set('code-run-origin', request.id, origin);
      const checkWorkspace = (path: string) => {
        agents.checkRouting(code);
        return repositoryPolicy.check(path, queued ? queued.origin : origin, request);
      };
      await repositoryRequests.validate(code);
      await taskAgentRunner.begin(request);
      const prepared = await agents.prepareExecution(code);
      if (prepared.terminal) {
        ctx.send(prepared.terminal);
        return;
      }
      if (prepared.initial) workspaces.initializeAgentSettings(request, prepared.initial);
      const linkedResult = agents.continuationContext({ ...request, kind: 'code' });
      const linkedReply = agents.isReply({ ...request, kind: 'code' });
      const exchangePolicy = agents.replyPolicy(code);
      const stopped = agents.skipStoppedExecution(code);
      if (stopped) {
        ctx.send(stopped);
        return;
      }
      let execution;
      try {
        execution = agents.startExecution(code, ctx.signal);
      } catch (error) {
        const terminal = agents.skipStoppedExecution(code);
        if (!terminal) throw error;
        ctx.send(terminal);
        return;
      }
      let terminal = false;
      const send: typeof ctx.send = event => {
        const frame = event && typeof event === 'object' ? event as Record<string, unknown> : undefined;
        if (frame) execution.observe(frame);
        if (frame?.type === 'done' || frame?.type === 'error' || frame?.type === 'cancelled') {
          terminal = true;
          execution.finish();
          const exhausted = agents.budgetFailure(execution.signal);
          if (exhausted && frame.queueAction !== 'cancel') {
            ctx.send({ type: 'error', requestId: request.id, code: 'agent_exchange_budget', message: exhausted });
            return;
          }
        }
        ctx.send(event);
      };
      try {
        await runCodeTurn({ ...request, linkedResult, linkedReply, exchangePolicy, previousStop: prepared.previousStop }, {
          orchestrationMode: !request.scheduledTaskId && !request.teamRequest && (request.workerId || request.mode === 'in-place')
            ? workspaces.orchestration.view(request).mode : undefined,
          taskRunsComputer: computerId(),
          agentSourceId: () => agents.suppressAgentTools(code) ? undefined : agents.sourceFor(request),
          onExecutionSettings: request.agentMessage ? report => agents.recordExecution({ ...request, kind: 'code' }, report) : undefined,
          recall: (query, repoId) => recallContext(recall, query, repoId ? codeRecallRepository(query, repoId) : undefined),
          memoryContext: query => recall.memoryContext(query),
          progress: progressChecks,
          checkWorkspace,
          uploadedFileContext: ids => attachments.context(ids),
          onAttachment: async attachment => { await attachments.bind([attachment.id], request.id); },
          videoContext: (ids, signal) => videoContext(videos, ids, speech, signal),
          prepareWorkspace: (request) => workspaces.prepare(request),
          planContext: request => workspaces.planContext(request),
          batchInstructions: () => configView(config).batchInstructions!,
          workflowSessions: {
            seen: session => turnLogs.runtime.get<string>('workflow-sessions', session),
            record: (session, hash) => turnLogs.runtime.set('workflow-sessions', session, hash),
            forget: session => turnLogs.runtime.delete('workflow-sessions', session),
          },
          replyContext: request => workspaces.replyContext(request),
          recoveryContext: (requestId) => workspaces.recoveryContext(requestId),
          repos: listAllowlist(config),
          executor,
          mcp: codingMcp,
          onApproval: (approval) => {
            execution.approval();
            return controls.request(request.id, approval, execution.signal, ctx.send, null);
          },
          send,
          signal: execution.signal,
          hold: ctx.hold,
          onBackgroundWait: ctx.backgroundWait,
          // ProviderRouter resolves live coding defaults and records their provenance.
          modelPreferences: workspaces.modelPreferences(request, effectiveModelLoadouts(config).code[0]!.provider),
          allowInPlace: config.allowInPlace,
          stopBeforeProvider: () => agents.skipStoppedExecution(code),
        });
      } catch (error) {
        if (!agents.budgetFailure(execution.signal)) throw error;
      } finally {
        if (!terminal && agents.budgetFailure(execution.signal)) send({ type: 'cancelled', requestId: request.id });
        execution.finish();
      }
    },
    // Phone-initiated clone (#78) is enabled when a workspace root is configured.
    cloneRepository: (input, signal) => cloneRepository(input, { roots: config.repoRoots, signal, lucidityFolder: config.lucidityFolder }),
    cloneHandler: config.workspaceRoot
      ? (req, ctx) =>
          cloneRepo(req, {
            workspaceRoot: config.workspaceRoot,
            roots: config.repoRoots,
            send: ctx.send,
            signal: ctx.signal,
            lucidityFolder: config.lucidityFolder,
          })
      : undefined,
    // Daemon Settings (phone-driven config). getConfig returns the redacted view;
    // setConfig persists to disk, applies the live half in-process (mutate `config` — the
    // job closures read it per run — and swap the executor's model/effort defaults), and
    // reports whether boot-wired fields changed so the phone can offer a restart.
    getConfig: speechConfigView,
    connectionHealth: ({ computerId, history }) => computerId === pairedComputerId
      ? connectionHistory.health(pairedComputerId, history) : undefined,
    setConfig: (patch, restart) => {
      if (patch.sttModel !== undefined) speech.validateModel(patch.sttModel);
      patch = normalizeProviderPatch(config, patch);
      const needsRestart = patchNeedsRestart(config, patch);
      writeConfigPatch(CONFIG_PATH, patch);
      applyPatchInMemory(config, patch);
      return {
        config: speechConfigView(),
        needsRestart,
        restarting: needsRestart && restart,
      };
    },
    // Relaunch by exiting cleanly: the LaunchAgent's KeepAlive=true brings the daemon back
    // with the fresh config (loadConfig at boot). Delayed so the ack flushes before the
    // socket dies. A foreground/dev daemon (no launchd) just exits — the dev restarts it.
    requestRestart: () => {
      console.error('[daemon] restarting to apply a config change.');
      setTimeout(() => {
        void shutdown();
      }, RESTART_ACK_FLUSH_MS);
    },
  });
  directWrites?.attach(roomClient.verifiedCodeAdmission);

  // Now that the socket exists, the publisher wired into the jobs above can actually reach the
  // phone. A board composed before this point is logged and dropped rather than queued (#320).
  attention.attach(roomClient.push);
  workspaces.linkAgentCompletions(agents.completions.bind(agents));
  const stopAgentCompletions = agents.startCompletions(({ repoId, workerId, mode }, requestId) => {
    roomClient.push({ kind: 'control', requestId, accepted: true, historyScope: { kind: 'code', repoId, workerId, mode } });
  });
  const memoryComputerId = computerId();
  const unsubscribeMemoryActivity = recall.subscribeMemoryActivity(checking => {
    roomClient.push({ kind: 'memory-activity', computerId: memoryComputerId, checking });
  });
  repositoryRequests.start();
  taskAgentRunner.start();

  // Live branch in the phone's header (#121 follow-up): watch each in-place repo's HEAD and push a
  // fresh `repos` the instant the Mac's checkout moves, so the header doesn't wait for the phone's
  // next poll. Roots are captured once — a repo cloned in later is still covered by the ordinary
  // poll until the next restart.
  const branchAllow = listAllowlist(config);
  const branchRoots = branchAllow
    .flatMap((r) => resolveRepo(r.id, branchAllow) ?? [])
    .map((r) => r.root);
  const branchWatcher =
    branchRoots.length > 0
      ? watchBranches(branchRoots, () => {
          void roomClient.pushRepos();
        })
      : null;

  // A full disk fails uploads, replies and automations with errors that name nothing. Say so
  // when it happens, and once beforehand when very little is left.
  const diskWatch = new DiskWatch({
    free: () => freeDiskBytes(homedir()),
    notify: (free, kind) => deliverer.deliver(kind === 'disk_full'
      ? { title: 'Lucidity: disk full', body: `Something just failed on ${config.machineName} for lack of space. ${formatSpace(free)} free now.` }
      : { title: 'Lucidity: low disk space', body: `${formatSpace(free)} free on ${config.machineName}. Photos, replies and automations can fail until you free some.` }),
    alert: (freeBytes, kind) => roomClient.push({
      type: 'computer_alert', alert: kind, computerId: memoryComputerId, freeBytes, checkedAt: Date.now(),
    }),
  });
  const logDiskError = (error: unknown) => console.error(`[disk] ${String(error)}`);
  onDiskFailure(() => void diskWatch.failure().catch(logDiskError));
  const diskSweep = setInterval(() => void diskWatch.check().catch(logDiskError), 60_000);
  diskSweep.unref();
  // Archive-on-merge has no event to hang on (the merge happens on GitHub), so look every few
  // minutes. It asks gh only for worktrees in repositories that turned the setting on.
  const mergedSweep = setInterval(() => {
    if (!admission.accepting) return;
    void admission.run(() => workspaces.archiveMerged(mergedPrHead)).catch(() => {});
  }, 5 * 60_000);
  mergedSweep.unref();
  const lifecycleSweep = setInterval(() => {
    if (!admission.accepting) return;
    void admission.run(() => workspaces.processLifecycle()).catch(error => {
      console.error(`[worktrees] ${String(error)}`);
    });
  }, 1_000);
  lifecycleSweep.unref();

  const tz = config.timezone ? ` ${config.timezone}` : '';
  const next = automationStore
    .jobs()
    .find((job) => job.id === 'builtin:briefing' && job.enabled)?.nextRunAt;
  const weekly = config.weeklyReview
    ? `; weekly review ${config.weeklyReviewTime} (day ${config.weeklyReviewDay})`
    : '';
  const enabledCaps = Object.entries(config.capabilities)
    .filter(([, on]) => on)
    .map(([name]) => name);
  const tools = enabledCaps.length
    ? `chat tools: ${enabledCaps.join(', ')}`
    : 'chat tools: off (read-only)';
  const shell = chatAgent
    ? ` Shell: ${config.agentMode === 'danger' ? 'GOD MODE (bypass)' : 'Puny God (auto)'} in ${chatAgent.cwd}.`
    : '';
  // Package pins keep the SDK, native runtime, and protocol contract aligned.
  const runtimeVersions = `Claude Agent SDK ${CLAUDE_AGENT_SDK_VERSION}; Codex ${CODEX_RUNTIME_VERSION}`;

  console.error(
    `[daemon] Lucid daemon started. Briefing ${config.briefingTime}${tz} → ${deliverer.name}${weekly}. ` +
      `Scheduled work: ${config.scheduledWork !== false ? 'on' : 'off'}. Next briefing: ${next ?? 'none'}. Chat on 127.0.0.1:${config.chatPort}. ` +
      `Room dialing ${config.apiUrl}. ${tools}.${shell} ${runtimeVersions}.`,
  );

  let cleaningUp: Promise<void> | undefined;
  let stopWatchingPairing: (() => void) | undefined;
  const cleanup = (): Promise<void> => {
    if (cleaningUp) return cleaningUp;
    console.error('[daemon] shutting down.');
    stopWatchingPairing?.();
    development?.dispose();
    const drained = admission.pause();
    speech.dispose();
    const stoppedAutomations = automations.stop();
    connectionHistory.stop();
    chatServer.close();
    branchWatcher?.stop();
    clearInterval(mergedSweep);
    clearInterval(diskSweep);
    onDiskFailure(undefined);
    const stoppedAttachmentCleanup = attachmentCleanup.stop();
    clearInterval(lifecycleSweep);
    unsubscribeMemoryActivity?.();
    stopAgentCompletions();
    roomClient.stop();
    editor.close();
    roomController.abort();
    const stoppedHostReads = hostReads?.close().catch(hostReadError);
    const stoppedHostWrites = hostWrites?.close().catch(hostWriteError);
    const stoppedPairedLan = pairedLan?.close();
    accountService.dispose();
    cleaningUp = (async () => {
      await Promise.all([
        drained,
        stoppedAutomations,
        stoppedAttachmentCleanup,
        stoppedHostReads,
        stoppedHostWrites,
        stoppedPairedLan,
        roomClient.drain(),
        lucidInvocations.drain(),
        repositoryRequests.drain(),
        taskAgentRunner.drain(),
        ...Object.values(providers).map((provider) => provider.dispose()),
      ]);
      await queue.drain();
      turnLogs.close();
      lease?.close();
    })();
    return cleaningUp;
  };
  let shuttingDown: Promise<void> | undefined;
  const shutdown = (): Promise<void> => shuttingDown ??= (managed ? managed.shutdown() : cleanup())
    .then(() => { process.exit(0); }).catch((error) => {
      console.error(`[daemon] shutdown failed: ${String(error)}`);
      process.exit(1);
    });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await chatListening;
  managed?.initialize(cleanup);
  if (managed) stopWatchingPairing = watchManagedPairing(CONFIG_PATH, config, () => { void shutdown(); });
  development?.initialize();
  initialized = true;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
