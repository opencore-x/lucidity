import { z } from 'zod';

export const GITHUB_REFRESH_MS = 12 * 60 * 60 * 1000;
export const GITHUB_RETRY_MS = 15 * 60 * 1000;

export const GitHubContributionDaySchema = z.object({
  date: z.iso.date(),
  contributionCount: z.number().int().nonnegative(),
  contributionLevel: z.enum([
    'NONE',
    'FIRST_QUARTILE',
    'SECOND_QUARTILE',
    'THIRD_QUARTILE',
    'FOURTH_QUARTILE',
  ]),
});

export const GitHubContributionSnapshotSchema = z.object({
  login: z.string().regex(/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i),
  fetchedAt: z.number().int().positive(),
  totalContributions: z.number().int().nonnegative(),
  weeks: z
    .array(
      z.object({
        contributionDays: z.array(GitHubContributionDaySchema).min(1).max(7),
      }),
    )
    .min(1)
    .max(54),
});

export const GitHubContributionsResponseSchema = z.object({
  status: z.enum([
    'ready',
    'refreshing',
    'unavailable',
    'reconnect',
    'disconnected',
  ]),
  snapshot: GitHubContributionSnapshotSchema.nullable(),
  retryAt: z.number().int().nonnegative(),
});

export type GitHubContributionDay = z.infer<typeof GitHubContributionDaySchema>;
export type GitHubContributionSnapshot = z.infer<
  typeof GitHubContributionSnapshotSchema
>;
export type GitHubContributionsResponse = z.infer<
  typeof GitHubContributionsResponseSchema
>;
