import { z } from 'zod';
export const CodingActivityLink = z.object({
  account: z.string().min(1).max(256), computer: z.string().min(1).max(128),
  repo: z.string().min(1).max(160), worker: z.union([z.literal('main'), z.uuid()]),
});
export type CodingActivityTarget = z.infer<typeof CodingActivityLink>;
export function activityLinkMatches(target: CodingActivityTarget, account: string, computer: string) {
  return target.account === account && target.computer === computer;
}
