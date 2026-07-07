import * as React from 'react';
import { View, ScrollView as RNScrollView } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, HStack, Image, Text as UIText } from '@expo/ui/swift-ui';
import { padding, foregroundStyle, font, glassEffect, shapes, contentShape, onTapGesture } from '@expo/ui/swift-ui/modifiers';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
import { RepoWheel } from '@/components/native/RepoWheel';
import { ConnectionToast, connStateOf, useStableConnState } from '@/components/native/ConnectionToast';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import { ChatSurface, CloneRepoSheet, HeaderNewTabButton, ACCENT, YELLOW } from '@/components/native/lucidChat';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';

const NEW_REPO = '__new__';

export default function CodeScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const glowIdle = useEnvStore((s) => s.glowIdle);

  const { sessions, status, closeCode, daemonConnected, machine, repos, activeRepo, setActiveRepo, openRepos, openRepo, needsAttention, hydrated, setViewing, code, reconnect, stop, closeSession, cloneRepo, getSnapshot, getDiagLog } =
    useLucid();
  const messages = activeRepo != null ? sessions[activeRepo] ?? EMPTY_MESSAGES : EMPTY_MESSAGES;
  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode));
  const [diagOpen, setDiagOpen] = React.useState(false);
  const composerRef = React.useRef<LucidComposerHandle>(null);
  const [showWheel, setShowWheel] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);

  // The wheel lists repos only (no general "Lucid" spoke — that lives on its own tab).
  const wheelItems = React.useMemo(
    () => [...repos.map((r) => ({ id: r.id, label: r.id })), { id: NEW_REPO, label: '＋ New repo…' }],
    [repos],
  );
  const attentionList = React.useMemo(() => Array.from(needsAttention).filter((id) => id !== ''), [needsAttention]);
  // Show the fan wheel when explicitly opened OR when no repo is open. Gated on `hydrated`
  // so a returning user's restored coding session doesn't flash the wheel.
  const wheelVisible = hydrated && (showWheel || activeRepo == null);

  // While focused with a repo open the user is viewing it — clears its attention dot;
  // re-runs when the open repo changes. null while on the wheel / off-tab.
  useFocusEffect(
    React.useCallback(() => {
      setViewing(wheelVisible ? null : activeRepo);
      return () => setViewing(null);
    }, [setViewing, activeRepo, wheelVisible]),
  );

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen
        options={{
          title: activeRepo ?? 'Code',
          headerShown: !wheelVisible,
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          headerLeft: () => <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />,
          // Blur the native composer first (RN Keyboard.dismiss can't resign a SwiftUI field)
          // so the fan wheel opens in full, not squeezed above the keyboard.
          headerRight: () => <HeaderNewTabButton onPress={() => { composerRef.current?.dismissKeyboard(); setShowWheel(true); }} scheme={scheme} />,
        }}
      />
      {/* Ambient glow behind the coding transcript — same field as the Lucid pod. */}
      <ChatGlow style={glowStyle} thinking={sending} idleEnabled={glowIdle} scheme={scheme} />
      {!wheelVisible ? (
        <View style={{ flex: 1, paddingTop: headerHeight }}>
          {openRepos.length > 0 ? (
            // Show the strip whenever a coding session is open — even a single one — so its
            // close × is always reachable to close down to the repo wheel. Transparent so the
            // ambient glow shows through the gaps between the glass capsules.
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: 'transparent', marginTop: 8 }}>
              <RNScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flex: 1 }}
                contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7 }}>
                {/* One Host wraps the whole pill row (like ConnectionToast) so each tab is a
                    native Liquid Glass capsule; the RN ScrollView still owns horizontal scroll. */}
                <Host matchContents colorScheme={scheme}>
                  <HStack spacing={6}>
                    {openRepos.map((key) => {
                      const isActive = key === activeRepo;
                      const attention = needsAttention.has(key);
                      return (
                        <HStack
                          key={key}
                          spacing={5}
                          modifiers={[
                            padding({ horizontal: 11, vertical: 6 }),
                            // Tint the active tab rather than a flat fill (keeps the glass material alive).
                            glassEffect({ glass: { variant: 'regular', interactive: true, ...(isActive ? { tint: ACCENT } : {}) }, shape: 'capsule' }),
                            contentShape(shapes.capsule()),
                            onTapGesture(() => setActiveRepo(key)),
                          ]}>
                          {attention ? <Image systemName="circle.fill" size={7} color={YELLOW} /> : null}
                          <UIText modifiers={[foregroundStyle(isActive ? '#FFFFFF' : COLORS[scheme].foreground), font({ size: 13, weight: isActive ? 'semibold' : 'regular' })]}>
                            {key}
                          </UIText>
                          {/* Close ×: its own tap gesture on the inner symbol (not a nested Button)
                              so it closes without the button-in-button trap. */}
                          {isActive ? (
                            <Image
                              systemName="xmark"
                              size={11}
                              color="#FFFFFF"
                              modifiers={[contentShape(shapes.circle()), onTapGesture(() => closeSession(key))]}
                            />
                          ) : null}
                        </HStack>
                      );
                    })}
                  </HStack>
                </Host>
              </RNScrollView>
            </View>
          ) : null}
          <ChatSurface
            messages={messages}
            emptyHint={activeRepo ? `Ask Lucid to make a change in ${activeRepo}.` : ''}
            placeholder={activeRepo ? `What should Lucid change in ${activeRepo}?` : 'Pick a repo…'}
            onSubmit={(t) => { if (activeRepo) code(activeRepo, t); }}
            onStop={() => { if (activeRepo) stop(activeRepo); }}
            sending={sending}
            composerRef={composerRef}
            scheme={scheme}
            dark={dark}
          />
        </View>
      ) : null}
      <ConnectionToast state={connState} machine={machine} onReconnect={reconnect} colorScheme={scheme} />
      <RoomDiagnostics
        visible={diagOpen}
        onClose={() => setDiagOpen(false)}
        getSnapshot={getSnapshot}
        getDiagLog={getDiagLog}
        scheme={scheme}
        colors={colors}
      />
      {wheelVisible ? (
        <RepoWheel
          items={wheelItems}
          active={activeRepo ?? ''}
          busy={attentionList}
          dismissible={activeRepo != null}
          onPick={(id) => {
            setShowWheel(false);
            if (id === NEW_REPO) setCloneOpen(true);
            else openRepo(id); // stack a tab (don't replace) + focus it
          }}
          onClose={() => setShowWheel(false)}
        />
      ) : null}
      <CloneRepoSheet
        visible={cloneOpen}
        onClose={() => setCloneOpen(false)}
        cloneRepo={cloneRepo}
        colors={colors}
        scheme={scheme}
      />
    </View>
  );
}
