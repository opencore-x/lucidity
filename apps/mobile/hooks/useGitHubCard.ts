import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import { useState } from 'react';
import { Linking, useWindowDimensions } from 'react-native';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useGitHubContributions } from './useGitHubContributions';
import { useConnectGitHub } from './useConnectGitHub';

export function useGitHubCard() {
  const query = useGitHubContributions();
  const connection = useConnectGitHub();
  const [linkError, setLinkError] = useState(false);
  const { width } = useWindowDimensions();
  const large = useIsLargeScreen();
  const tile = useDeckCardLayout();
  const contentWidth = tile
    ? tile.width - 32
    : (large ? Math.min(width, READABLE_CONTENT_WIDTH) : width) - 32 - 48;
  const snapshot = query.data?.snapshot;
  const needsConnection =
    query.isAccountLoaded && (!query.connected || query.data?.status === 'disconnected');
  const reconnect = query.data?.status === 'reconnect';
  const loading = query.isFetching || query.isPending || query.data?.status === 'refreshing';
  const action =
    needsConnection || reconnect
      ? {
          label: connection.connecting
            ? 'Connecting…'
            : reconnect
              ? 'Reconnect GitHub'
              : 'Connect GitHub',
          onPress: () => {
            void connection.connect();
          },
          pending: connection.connecting,
          pendingLabel: 'Connecting…',
        }
      : snapshot
        ? {
            label: 'Open GitHub',
            busy: loading,
            pendingLabel: 'Updating…',
            onPress: () => {
              setLinkError(false);
              void Linking.openURL(`https://github.com/${snapshot.login}`).catch(() =>
                setLinkError(true)
              );
            },
          }
        : {
            label: loading ? 'Loading activity…' : 'Try again',
            onPress: () => {
              void query.refetch();
            },
            pending: loading,
            pendingLabel: 'Loading activity…',
          };
  return {
    query,
    action,
    needsConnection,
    contentWidth,
    message:
      connection.error ??
      (query.connectionError
        ? 'Could not check your GitHub connection. Please try again.'
        : linkError
          ? 'Could not open GitHub. Please try again.'
          : null),
  };
}
