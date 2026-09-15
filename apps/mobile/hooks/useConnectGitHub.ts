import { useRef, useState } from 'react';
import { useUser } from '@clerk/clerk-expo';
import * as AuthSession from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { useQueryClient } from '@tanstack/react-query';
import type { GitHubContributionsResponse } from '@lucidity/shared';
import { githubApi } from '@/api/github';
import { saveGitHubContributions } from '@/lib/githubContributionStorage';
import { API_URL } from '@/stores/envStore';

/** Link GitHub to the current Lucidity account without signing out or creating another user. */
export function useConnectGitHub() {
  const { user } = useUser();
  const client = useQueryClient();
  const locked = useRef(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    if (!user || locked.current) return;
    locked.current = true;
    setConnecting(true);
    setError(null);
    try {
      const redirectUrl = AuthSession.makeRedirectUri({
        scheme: 'lucidity',
        path: 'github-connect',
      });
      const existing = user.externalAccounts.find((account) => account.provider === 'github');
      const account = existing
        ? await existing.reauthorize({ redirectUrl })
        : await user.createExternalAccount({ strategy: 'oauth_github', redirectUrl });
      const url = account.verification?.externalVerificationRedirectURL;
      if (url) {
        const result = await WebBrowser.openAuthSessionAsync(url.toString(), redirectUrl);
        if (result.type !== 'success') return;
      }
      const updated = await user.reload();
      const connected = updated.externalAccounts.find(
        (account) => account.provider === 'github' && account.verification?.status === 'verified'
      );
      if (!connected) {
        setError('GitHub could not be connected. Please try again.');
      } else {
        await githubApi.reconnected();
        const scope = `${API_URL}:${updated.id}:${connected.id}`;
        const key = ['githubContributions', scope];
        const cached = client.getQueryData<GitHubContributionsResponse>(key);
        if (cached) {
          const next = { ...cached, retryAt: 0 };
          client.setQueryData(key, next);
          await saveGitHubContributions(scope, next);
        }
        await client.invalidateQueries({ queryKey: key });
      }
    } catch {
      setError('Could not connect GitHub. Please try again.');
    } finally {
      locked.current = false;
      setConnecting(false);
    }
  };
  return { connect, connecting, error };
}
