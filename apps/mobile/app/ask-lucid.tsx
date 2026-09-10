import { sessionProvider } from '@lucidity/shared';
import * as React from 'react';
import { Stack } from 'expo-router';
import { useLucid } from '@/hooks/useLucidAsk';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ChatSurface } from '@/components/native/lucidChat';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function AskLucidScreen() {
  const { sessions, sessionIds, ask, stop, resend, dropQueued, steer } = useLucid();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const insets = useSafeAreaInsets();
  const messages = sessions[''] ?? [];
  return (
    <>
      <Stack.Screen options={{ title: 'Ask Lucid', headerLargeTitle: false }} />
      <ChatSurface
        messages={messages}
        emptyHint="Keep a draft here. Connect a computer when you want Lucid to respond."
        placeholder="Ask Lucid…"
        draftKey="chat"
        provider={sessionProvider(sessionIds[''])}
        onSubmit={(text, images) => ask(text, { images })}
        onStop={() => stop('')}
        onSteer={(text) => steer('', text)}
        onResend={(id) => resend('', id)}
        onDropQueued={(id) => dropQueued('', id)}
        sending={messages.some((m) => m.state === 'streaming')}
        scheme={scheme}
        dark={scheme === 'dark'}
        topInset={insets.top + 44}
        bottomInset={insets.bottom}
      />
    </>
  );
}
