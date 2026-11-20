import { z } from 'zod';
import { HandleSchema, PublicProfileSchema, type PublicProfile } from '@lucidity/shared';

export interface PeopleRequests {
  personProfile: { input: { id: string; handle: string }; output: PublicProfile };
}

export class PeopleService {
  constructor(private readonly options: {
    apiUrl: string;
    session: () => { accountId: string; credential: string } | undefined;
    fetch?: typeof fetch;
  }) {}

  async profile(input: unknown): Promise<PublicProfile> {
    const { id, handle } = z.object({ id: z.uuid(), handle: HandleSchema }).strict().parse(input);
    const session = this.options.session();
    if (!session) throw Error('Sign in to view this profile.');
    const response = await (this.options.fetch ?? fetch)(new URL(`/api/users/by-handle/${encodeURIComponent(handle)}`, this.options.apiUrl), {
      headers: { Authorization: `Bearer ${session.credential}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    const profile = response.ok ? PublicProfileSchema.parse(await response.json()) : undefined;
    const current = this.options.session();
    if (current?.accountId !== session.accountId || current?.credential !== session.credential) throw Error('Your account changed. Reopen the profile.');
    if (!profile) throw Error(response.status === 404 ? 'This profile is no longer available at this handle.' : 'Could not load this profile. Try again.');
    if (profile.id !== id) throw Error('This handle now belongs to someone else. The original sender is shown below.');
    return profile;
  }
}
