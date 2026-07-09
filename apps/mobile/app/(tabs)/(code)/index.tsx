import * as React from 'react';
import { View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image, Menu, Section, Button, ControlGroup } from '@expo/ui/swift-ui';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
import { RepoWheel } from '@/components/native/RepoWheel';
import { ConnectionToast, connStateOf, useStableConnState } from '@/components/native/ConnectionToast';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import { ChatSurface, CloneRepoSheet, HeaderNewTabButton, HeaderTitle, shareConversation, shortRepo, repoOwner, fabGlass, ACCENT, FAB_ICON_SIZE, YELLOW, type Suggestion } from '@/components/native/lucidChat';
import { HeaderBlurFade } from '@/components/native/HeaderBlurFade';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';

const NEW_REPO = '__new__';

/** Leading dot for a session row — conveys state at a glance (native menus tint every item
 *  the same colour, so state is carried by the dot's shape): filled = the open session,
 *  filled-with-! = a background reply that finished and is ready for review, hollow = idle. */
function sessionDot(id: string, active: string, attention: string[]) {
  if (id === active) return 'circle.fill' as const; // you're here
  if (attention.includes(id)) return 'exclamationmark.circle.fill' as const; // ready for review
  return 'circle' as const; // open, nothing new
}

/**
 * The floating session control — a glass FAB that opens a native menu: the open sessions
 * (switch, each with a state dot), then a compact icon row of Close · Clear · New. The + is
 * also mirrored in the header. Host-less on purpose — it renders inside ChatSurface's Host
 * so it rides the keyboard.
 */
function SessionMenu({
  repos,
  active,
  attention,
  hasAttention,
  onSwitch,
  onShare,
  onClear,
  onClose,
  onNew,
}: {
  repos: string[];
  active: string;
  attention: string[]; // sessions with an unseen finished reply (ready for review)
  hasAttention: boolean; // any background reply is waiting → tint the FAB icon yellow
  onSwitch: (id: string) => void;
  onShare: () => void;
  onClear: () => void;
  onClose: () => void;
  onNew: () => void;
}) {
  return (
    <Menu
      label={
        <Image systemName="square.stack" size={FAB_ICON_SIZE} color={hasAttention ? YELLOW : ACCENT} modifiers={fabGlass()} />
      }>
      {/* Sessions on top — short names to fit the menu width; a dot marks state. */}
      <Section title="Sessions">
        {repos.map((r) => (
          <Button key={r} label={shortRepo(r)} systemImage={sessionDot(r, active, attention)} onPress={() => onSwitch(r)} />
        ))}
      </Section>
      {/* SwiftUI ControlGroup caps the compact icon row at 3 — a 4th item spills to its own
          full-width row. So the row is close · clear · share; New spills below as "New conversation". */}
      <ControlGroup>
        <Button label="Close" systemImage="trash" role="destructive" onPress={onClose} />
        <Button label="Clear" systemImage="eraser" onPress={onClear} />
        <Button label="Share" systemImage="square.and.arrow.up" onPress={onShare} />
        <Button label="New conversation" systemImage="plus" onPress={onNew} />
      </ControlGroup>
    </Menu>
  );
}

export default function CodeScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const glowIdle = useEnvStore((s) => s.glowIdle);

  const { sessions, status, closeCode, daemonConnected, machine, repos, activeRepo, setActiveRepo, openRepos, openRepo, needsAttention, hydrated, setViewing, code, reconnect, stop, closeSession, clearSession, cloneRepo, getSnapshot, getDiagLog } =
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
  // Empty-chat hints for a coding session, scoped to the open repo.
  const codeSuggestions = React.useMemo<Suggestion[]>(
    () =>
      activeRepo
        ? [
            { icon: 'doc.text.magnifyingglass', label: 'Explain the codebase', prompt: `Give me a high-level tour of ${activeRepo}: what it does and how it's structured.` },
            { icon: 'ladybug', label: 'Find & fix a bug', prompt: `Find a bug in ${activeRepo} and fix it.` },
            { icon: 'checkmark.seal', label: 'Add tests', prompt: `Add tests for the most important untested code in ${activeRepo}.` },
            { icon: 'arrow.triangle.branch', label: 'Review changes', prompt: `Review the most recent changes in ${activeRepo} and flag anything risky.` },
          ]
        : [],
    [activeRepo],
  );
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
          title: activeRepo ? shortRepo(activeRepo) : 'Code',
          // Two-line title: the owner rides under the short repo name, restoring the owner/name
          // that shortRepo() drops. No repo open → plain "Code", no subtitle.
          headerTitle: () => (
            <HeaderTitle title={activeRepo ? shortRepo(activeRepo) : 'Code'} subtitle={activeRepo ? repoOwner(activeRepo) : null} scheme={scheme} />
          ),
          headerShown: !wheelVisible,
          // Transparent bar; <HeaderBlurFade> does the progressive-blur fade under it (not
          // headerBlurEffect, whose hard edge read as wrong). See (ask)/index for the why.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          headerLeft: () => <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />,
          // A simple + opens the repo picker (new session). Blur the SwiftUI composer first so
          // the wheel opens in full, not squeezed above the keyboard.
          headerRight: () => <HeaderNewTabButton onPress={() => { composerRef.current?.dismissKeyboard(); setShowWheel(true); }} scheme={scheme} />,
        }}
      />
      {/* Ambient glow behind the coding transcript — same field as the Lucid pod. */}
      <ChatGlow style={glowStyle} thinking={sending} idleEnabled={glowIdle} scheme={scheme} />
      {!wheelVisible ? (
        // No outer paddingTop: the surface fills to the top so its scroll extends UNDER the
        // transparent header; `topInset` clears the first row (see ChatSurface). <HeaderBlurFade>
        // (below) fades the transcript under the bar — only while the chat is up, not the wheel.
        <>
        <View style={{ flex: 1 }}>
          <ChatSurface
            messages={messages}
            emptyHint={activeRepo ? `Ask Lucid to work on ${activeRepo} — tap one, or just ask:` : ''}
            placeholder={activeRepo ? `What should Lucid change in ${activeRepo}?` : 'Pick a repo…'}
            onSubmit={(t) => { if (activeRepo) code(activeRepo, t); }}
            onStop={() => { if (activeRepo) stop(activeRepo); }}
            sending={sending}
            reconnecting={status !== 'open'}
            composerRef={composerRef}
            scheme={scheme}
            dark={dark}
            suggestions={codeSuggestions}
            topInset={headerHeight}
            fab={
              activeRepo ? (
                <SessionMenu
                  repos={openRepos}
                  active={activeRepo}
                  attention={attentionList}
                  hasAttention={attentionList.length > 0}
                  onSwitch={setActiveRepo}
                  onShare={() => void shareConversation(messages, shortRepo(activeRepo))}
                  onClear={() => clearSession(activeRepo)}
                  onClose={() => closeSession(activeRepo)}
                  onNew={() => { composerRef.current?.dismissKeyboard(); setShowWheel(true); }}
                />
              ) : null
            }
          />
        </View>
        <HeaderBlurFade barHeight={headerHeight} />
        </>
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
