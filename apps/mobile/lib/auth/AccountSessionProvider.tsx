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

  // Clerk hands out a new `getToken` function on re-renders within the same session. Registering
  // each one as a new session made the request guard reject every request still in flight, so a
  // request taking a few seconds rarely survived. This mount is the session (an account switch
  // remounts it by key); the latest getter is read through a ref.
  const latestGetToken = React.useRef(getToken);
  React.useLayoutEffect(() => {
    latestGetToken.current = getToken;
  }, [getToken]);
  React.useLayoutEffect(() => {
    const release = setTokenGetter((options) =>
      options ? latestGetToken.current(options) : latestGetToken.current(),
    );
    setReady(true);
    return release;
  }, []);

  React.useEffect(() => () => client.clear(), [client]);

  return ready ? <QueryClientProvider client={client}>{children}</QueryClientProvider> : null;
}
