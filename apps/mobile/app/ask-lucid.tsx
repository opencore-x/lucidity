import { stoppableTurn } from '@/lib/chat-transcript';
import * as React from 'react';
import { Stack } from 'expo-router';
import { useLucid } from '@/hooks/useLucidAsk';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ChatSurface } from '@/components/native/lucidChat';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useComputerAvailability } from '@/stores/computerStore';

export default function AskLucidScreen() {
  const { sessions, sessionIds, ask, stop, resend, dropQueued, steerQueued, providerOf, continueWith } =
    useLucid();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const insets = useSafeAreaInsets();
  const messages = sessions[''] ?? [];
  const provider = providerOf('');
  const availability = useComputerAvailability('ask', provider);
  return (
    <>
      <Stack.Screen options={{ title: 'Ask Lucid', headerLargeTitle: false }} />
      <ChatSurface
        messages={messages}
        emptyHint={
          availability.canSend
            ? 'What would you like to work on?'
            : 'Keep a draft here. Your message stays editable until you are ready to send.'
        }
        placeholder="Ask Lucid…"
        draftKey="chat"
        commandSessionId={sessionIds['']}
        provider={provider}
        onContinueWith={(to) => continueWith('', to)}
        onSubmit={(text, images) => ask(text, { images })}
        onStop={() => stop('')}
        onSteerQueued={(id) => steerQueued('', id)}
        onResend={(id) => resend('', id)}
        onDropQueued={(id) => dropQueued('', id)}
        sending={!!stoppableTurn(messages)}
        scheme={scheme}
        dark={scheme === 'dark'}
        topInset={insets.top + 44}
        bottomInset={insets.bottom}
      />
    </>
  );
}
