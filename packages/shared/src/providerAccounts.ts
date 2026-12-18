import { z } from 'zod';

export const ProviderAccountIdSchema = z.union([z.literal('current'), z.string().uuid()]);
const provider = z.enum(['claude', 'codex']);
const label = z.string().trim().min(1).max(60);
export const ProviderAccountSchema = z.object({
  id: ProviderAccountIdSchema, provider, label,
  source: z.enum(['current', 'managed', 'existing']),
  status: z.enum(['unknown', 'signed-in', 'sign-in-needed']),
  identity: z.string().max(300).optional(),
  plan: z.string().max(80).optional(),
  /** When the long-lived sign-in token saved on the computer stops working, in epoch milliseconds. */
  tokenExpiresAt: z.number().optional(),
  /** When a token was saved, for tokens whose expiry is not known, such as ones pasted in. */
  tokenSavedAt: z.number().optional(),
  /** Where the computer keeps the token this account uses. `config` means a plain config file rather than secure storage. */
  tokenStorage: z.enum(['keychain', 'file', 'config']).optional(),
});
export type ProviderAccount = z.infer<typeof ProviderAccountSchema>;
/** What a computer reports as the identity of an account that signs in with a token, because Claude shares no email for those. */
export const TOKEN_IDENTITY_LABEL = 'Signed in with a token';
export const ProviderAccountRuleSchema = z.object({
  scope: z.enum(['organization', 'repository']),
  target: z.string().trim().min(1).max(300),
  provider, accountId: ProviderAccountIdSchema,
  exclusive: z.literal(true).optional(),
}).refine(rule => !rule.exclusive || (rule.scope === 'organization' && rule.provider === 'codex'),
  'Only a Codex organization assignment can be exclusive.');
export type ProviderAccountRule = z.infer<typeof ProviderAccountRuleSchema>;
export const ProviderAccountsRoutingSchema = z.object({
  defaults: z.object({ claude: ProviderAccountIdSchema, codex: ProviderAccountIdSchema }),
  rules: z.array(ProviderAccountRuleSchema).max(200),
});
export type ProviderAccountsRouting = z.infer<typeof ProviderAccountsRoutingSchema>;
const WorkspaceScope = z.object({ repoId: z.string().min(1).max(300), workerId: z.uuidv7().optional() });
export type AccountWorkspace = z.infer<typeof WorkspaceScope>;
const knownWorkspace = WorkspaceScope.extend({ revision: z.string().min(1) });
// Only the computer sees the checkout path, Git remote and saved provider session.
const WorkspaceRoute = z.discriminatedUnion('state', [
  WorkspaceScope.extend({ state: z.literal('unknown') }),
  knownWorkspace.extend({ state: z.literal('ordinary') }),
  knownWorkspace.extend({ state: z.literal('exclusive'), accountId: ProviderAccountIdSchema }),
  knownWorkspace.extend({ state: z.literal('conflict'), accountId: ProviderAccountIdSchema.optional() }),
]);
export type AccountWorkspaceRoute = z.infer<typeof WorkspaceRoute>;
export const ProviderAccountCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), inspectCurrent: z.boolean().optional(), workspaces: z.array(WorkspaceScope).max(32).optional() }),
  z.object({ action: z.literal('add'), provider, label, directory: z.string().min(1).max(2000).optional() }),
  z.object({ action: z.literal('rename'), provider, accountId: ProviderAccountIdSchema, label }),
  z.object({ action: z.literal('remove'), provider, accountId: ProviderAccountIdSchema }),
  z.object({ action: z.literal('check'), provider, accountId: ProviderAccountIdSchema }),
  z.object({ action: z.literal('login'), provider, accountId: ProviderAccountIdSchema, method: z.enum(['signin', 'token']).optional() }),
  z.object({ action: z.literal('loginCli'), provider: z.literal('codex'), accountId: ProviderAccountIdSchema }),
  z.object({ action: z.literal('clearToken'), accountId: ProviderAccountIdSchema.optional() }),
  z.object({ action: z.literal('saveToken'), accountId: ProviderAccountIdSchema, token: z.string().trim().min(20).max(500), /** When the pasted token was created, if the user knows, so its expiry can be shown. */ createdAt: z.number().int().positive().optional() }),
  z.object({ action: z.literal('cancel'), loginId: z.string().uuid() }),
  z.object({ action: z.literal('input'), loginId: z.string().uuid(), data: z.string().min(1).max(4000) }),
  z.object({ action: z.literal('route'), revision: z.number().int().nonnegative(), routing: ProviderAccountsRoutingSchema }),
  // Older relays must reject this entire operation instead of dropping an unknown rule field.
  z.object({ action: z.literal('routeExclusive'), revision: z.number().int().nonnegative(), routing: ProviderAccountsRoutingSchema }),
]);
export type ProviderAccountCommand = z.infer<typeof ProviderAccountCommandSchema>;
export const ProviderAccountsViewSchema = z.object({
  revision: z.number().int().nonnegative(),
  accounts: z.array(ProviderAccountSchema),
  routing: ProviderAccountsRoutingSchema,
  /** Set by computers that can create and store a long-lived sign-in token. Older ones omit it. */
  tokenSupported: z.boolean().optional(),
  codexCliLogin: z.literal(true).optional(),
  exclusiveSupported: z.literal(true).optional(),
  workspaceRoutes: z.array(WorkspaceRoute).max(32).optional(),
  /** Profile folders on the computer that look signed in and are not linked yet. */
  profiles: z.array(z.object({ provider, directory: z.string().max(2000), name: z.string().max(200) })).optional(),
  logins: z.array(z.object({
    id: z.string().uuid(), provider, accountId: ProviderAccountIdSchema,
    state: z.enum(['waiting', 'complete', 'failed', 'cancelled', 'expired']),
    url: z.string().url().optional(), code: z.string().max(100).optional(),
    message: z.string().max(500), expiresAt: z.number(),
    method: z.enum(['signin', 'token', 'cli']).optional(),
    /** A recognized sign-in prompt. Older computers may still return a terminal transcript. */
    output: z.string().max(100_000).optional(),
  })),
});
export type ProviderAccountsView = z.infer<typeof ProviderAccountsViewSchema>;

/** Replace one assignment atomically, preserving the other provider and overrides. */
export function assignProviderAccount(view: ProviderAccountsView, input: ProviderAccountRule): ProviderAccountCommand {
  const rule = ProviderAccountRuleSchema.parse(input);
  rule.target = providerAccountTarget(rule.target, rule.scope);
  if (rule.exclusive || view.routing.rules.some(old => old.exclusive && old.target === rule.target))
    throw new Error('Manage exclusive assignments in account details.');
  return { action: 'route', revision: view.revision, routing: { ...view.routing,
    rules: [...view.routing.rules.filter(old => old.provider !== rule.provider || old.scope !== rule.scope || old.target !== rule.target), rule] } };
}

/** Canonical Git host/owner[/repository], also accepts HTTPS and SSH remotes. */
export function providerAccountTarget(value: string, scope: ProviderAccountRule['scope']): string {
  const raw = value.trim().replace(/^git@([^:]+):/, '$1/').replace(/^ssh:\/\/git@/, '').replace(/^https?:\/\//, '').replace(/\/$/, '').replace(/\.git$/, '');
  const parts = raw.split('/');
  // A fully qualified DNS name with a trailing dot addresses the same Git host.
  parts[0] = parts[0]!.replace(/\.$/, '');
  if (parts.length !== (scope === 'organization' ? 2 : 3) ||
    !parts[0].includes('.') || parts[0].split('.').some(segment => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(segment)) ||
    parts.some(part => !/^[a-z0-9_.-]+$/i.test(part) || part === '.' || part === '..'))
    throw new Error(scope === 'organization' ? 'Use a Git host and organization, such as github.com/acme.' : 'Use a Git host, organization and repository, such as github.com/acme/app.');
  return parts.join('/').toLowerCase();
}
