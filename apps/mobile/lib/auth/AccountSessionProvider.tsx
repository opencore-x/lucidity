import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setTokenGetter, type TokenGetter } from './requestSession';

type Props = {
  children: React.ReactNode;
  sessionKey: string;
  getToken: TokenGetter;
  resetUi?: () => void;
};

export function AccountSessionProvider({ sessionKey, ...props }: Props) {
  // A new cache AND a new consumer tree, before the next account renders.
  return <AccountSession key={sessionKey} {...props} />;
}

function AccountSession({ children, getToken, resetUi }: Omit<Props, 'sessionKey'>) {
  const [client] = React.useState(() => new QueryClient());
  const [ready, setReady] = React.useState(false);

  React.useLayoutEffect(() => {
    resetUi?.();
    return () => resetUi?.();
  }, [resetUi]);

  React.useLayoutEffect(() => {
    const release = setTokenGetter(getToken);
    setReady(true);
    return release;
  }, [getToken]);

  React.useEffect(() => () => client.clear(), [client]);

  return ready ? <QueryClientProvider client={client}>{children}</QueryClientProvider> : null;
}
