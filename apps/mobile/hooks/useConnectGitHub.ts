import { useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-expo';
import * as WebBrowser from 'expo-web-browser';
import { useQueryClient } from '@tanstack/react-query';
import { completeGitHubCallback, githubApi } from '@/api/github';
import { API_URL } from '@/stores/envStore';
import { githubConnectionErrorMessage, githubConnectionKey } from '@/lib/auth/githubConnection';

/** Authorize a data source without modifying the user's Lucidity login accounts. */
export function useConnectGitHub() {
  const { userId } = useAuth();
  const client = useQueryClient();
  const locked = useRef(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    if (!userId || locked.current) return;
    locked.current = true;
    setConnecting(true);
    setError(null);
    try {
      const { authorizationUrl, redirectUrl } = await githubApi.start();
      const result = await WebBrowser.openAuthSessionAsync(authorizationUrl, redirectUrl);
      if (result.type !== 'success') return;
      const connection = await completeGitHubCallback(`${API_URL}:${userId}`, result.url);
      await client.cancelQueries({ queryKey: githubConnectionKey(API_URL, userId) });
      client.setQueryData(githubConnectionKey(API_URL, userId), { available: true, connection });
    } catch (error) {
      setError(githubConnectionErrorMessage(error));
    } finally {
      locked.current = false;
      setConnecting(false);
    }
  };
  return { connect, connecting, error };
}
