import type { ProviderAccountCommand, ProviderAccountRule, ProviderAccountsView } from '@lucidity/shared';

// The shared schema and host validation ship with the routing service.
export type AccountRule = ProviderAccountRule & { exclusive?: true };
export type AccountRouting = Omit<ProviderAccountsView['routing'], 'rules'> & { rules: AccountRule[] };
export type AccountView = Omit<ProviderAccountsView, 'routing'> & { routing: AccountRouting; exclusiveSupported?: true };
export type AccountCommand = ProviderAccountCommand | { action: 'routeExclusive'; revision: number; routing: AccountRouting };
export type SendAccountCommand = (command: AccountCommand, options?: { assignmentReview?: boolean; progressInButton?: boolean }) => Promise<AccountView | null>;

export const organizationOf = (rule: Pick<AccountRule, 'scope' | 'target'>) => rule.scope === 'organization'
  ? rule.target : rule.target.split('/').slice(0, 2).join('/');
export const ruleKey = (rule: AccountRule) => JSON.stringify([rule.provider, rule.scope, rule.target]);
export const sameAccount = (rule: AccountRule, provider: AccountRule['provider'], accountId: string) =>
  rule.provider === provider && rule.accountId === accountId;

export function assignmentLock(rules: AccountRule[], candidate: AccountRule) {
  return rules.find(rule => rule.exclusive && (organizationOf(candidate) === rule.target ||
    sameAccount(rule, candidate.provider, candidate.accountId)));
}

export function exclusivityConflicts(rules: AccountRule[], proposed: AccountRule) {
  return rules.filter(rule => ruleKey(rule) !== ruleKey(proposed) && (organizationOf(rule) === proposed.target ||
    sameAccount(rule, proposed.provider, proposed.accountId)));
}
