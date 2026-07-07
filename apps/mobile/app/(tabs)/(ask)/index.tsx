import * as React from 'react';
import { View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, Button, Image } from '@expo/ui/swift-ui';
import { buttonStyle, frame } from '@expo/ui/swift-ui/modifiers';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
import { ConnectionToast, connStateOf, useStableConnState } from '@/components/native/ConnectionToast';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import { ChatSurface, ACCENT } from '@/components/native/lucidChat';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';

/** A bare header button (iOS 26 glasses header items automatically). Requests a briefing. */
function HeaderBriefingButton({ onPress, scheme }: { onPress: () => void; scheme: 'dark' | 'light' }) {
  return (
    <Host matchContents colorScheme={scheme}>
      <Button onPress={onPress} modifiers={[buttonStyle('plain'), frame({ width: 32, height: 32 })]}>
        <Image systemName="list.bullet.rectangle" size={18} color={ACCENT} />
      </Button>
    </Host>
  );
}

export default function LucidChatScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const glowIdle = useEnvStore((s) => s.glowIdle);

  const { sessions, status, closeCode, daemonConnected, machine, ask, briefing, reconnect, stop, setViewing, getSnapshot, getDiagLog } =
    useLucid();
  const messages = sessions[''] ?? EMPTY_MESSAGES;
  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');
  // Debounced so a brief socket flap (e.g. the daemon restarting) doesn't flash the toast.
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode));
  const [diagOpen, setDiagOpen] = React.useState(false);
  const composerRef = React.useRef<LucidComposerHandle>(null);

  // While this pod is focused the user is viewing the general chat — clears its
  // attention dot and marks new '' replies as seen. Reset to null on blur.
  useFocusEffect(
    React.useCallback(() => {
      setViewing('');
      return () => setViewing(null);
    }, [setViewing]),
  );

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen
        options={{
          title: 'Lucid',
          // Transparent so the ambient field bleeds to the very top behind a floating
          // title (Gemini-style), instead of a flat bar clipping the gradient. Content
          // below is inset by `headerHeight` to compensate for the now-overlapping bar.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          // Status dot on the LEFT (tap → room diagnostics); a briefing button on the RIGHT.
          headerLeft: () => <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />,
          headerRight: () => <HeaderBriefingButton onPress={() => briefing('')} scheme={scheme} />,
        }}
      />
      {/* Ambient glow behind the chat — the user picks the style (or Off) in
          Settings → Chat Glow. Absolute-fill, first painted child so every sibling
          (transcript, toast) layers above it. */}
      <ChatGlow style={glowStyle} thinking={sending} idleEnabled={glowIdle} scheme={scheme} />
      <View style={{ flex: 1, paddingTop: headerHeight }}>
        <ChatSurface
          messages={messages}
          emptyHint="Ask Lucid about your day — your tasks, what to focus on, or a quick briefing."
          placeholder="Ask Lucid…"
          onSubmit={ask}
          onStop={() => stop('')}
          sending={sending}
          composerRef={composerRef}
          scheme={scheme}
          dark={dark}
        />
      </View>
      {/* Connection status as a floating Liquid Glass toast — absolutely positioned just
          above the composer (rides up with the keyboard), so it never shifts the layout. */}
      <ConnectionToast state={connState} machine={machine} onReconnect={reconnect} colorScheme={scheme} />
      <RoomDiagnostics
        visible={diagOpen}
        onClose={() => setDiagOpen(false)}
        getSnapshot={getSnapshot}
        getDiagLog={getDiagLog}
        scheme={scheme}
        colors={colors}
      />
    </View>
  );
}
