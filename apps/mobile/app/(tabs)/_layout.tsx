import { useAuth } from '@clerk/clerk-expo';
import { usePendingCodingActivityStore } from '@/stores/pendingCodingActivityStore';
import { isActiveTurn } from '@/lib/chat-transcript';
import * as React from 'react';
import { View } from 'react-native';
import { Tabs } from 'expo-router/js-tabs';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLucid } from '@/hooks/useLucidAsk';
import { useWorktreeAttentionStore, worktreesHaveNews } from '@/stores/worktreeAttentionStore';
import { LucidTabBar } from '@/components/tabbar/LucidTabBar';
import { LucidSidebar } from '@/components/tabbar/LucidSidebar';
import {
  RealBottomInsetProvider,
  useChromeInsets,
  useChromeMode,
} from '@/components/tabbar/chrome';
import { LucidAccessory } from '@/components/native/LucidAccessory';
import { ComputerUpdateBanner } from '@/components/native/ComputerUpdateBanner';
import { useActStore } from '@/stores/actStore';
import { useChatStopStore } from '@/stores/chatStopStore';
import { useAiConsentPrompt } from '@/hooks/useAiConsent';
import { useEnvStore } from '@/stores/envStore';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { usePendingInviteStore } from '@/stores/pendingInviteStore';
import { Redirect, usePathname, useSegments } from 'expo-router';
import { usePendingTaskShareStore } from '@/stores/pendingTaskShareStore';

/**
 * The tab shell.
 *
 * Was `NativeTabs` (`expo-router/unstable-native-tabs`) until GH #96 — see
 * `components/tabbar/LucidTabBar.tsx` for why it's hand-rolled now. The short version is that a
 * native trigger cannot be tapped without navigating, which made a Lucid slot impossible and
 * forced it into a FAB.
 *
 * `Tabs` comes from `expo-router/js-tabs`; the same symbol is still re-exported from
 * `expo-router` itself but is deprecated there.
 */
/**
 * Launch lands on the Dashboard. The app opens at "/", which the Dashboard, Code, Tasks and Team
 * tabs all answer (each has an `index`), and with no initial route named Expo Router broke the tie
 * by sort order: Code, every cold start. It prefers a route marked initial, and per its own note
 * (`getStateFromPath-forks.js`) that has to be named at each group level, hence the matching
 * setting in `(dashboard)/_layout.tsx`.
 */
export const unstable_settings = { initialRouteName: '(dashboard)' };

export default function TabLayout() {
  const { userId: activityAccount } = useAuth();
  const codingTarget = usePendingCodingActivityStore(s => s.target);
  const codingHydrated = usePendingCodingActivityStore(s => s.hydrated);
  const segments = useSegments();
  React.useEffect(() => {
    if (codingTarget && activityAccount && codingTarget.account !== activityAccount)
      usePendingCodingActivityStore.getState().setTarget(null);
  }, [codingTarget, activityAccount]);
  const hasOnboarded = useNavPrefsStore((s) => s.hasOnboarded);
  const hasHydrated = useNavPrefsStore((s) => s.hasHydrated);
  const pendingInvite = usePendingInviteStore((s) => s.token);
  const pendingJoin = usePendingInviteStore((s) => s.joinToken);
  const inviteHydrated = usePendingInviteStore((s) => s.hasHydrated);
  const pendingTask = usePendingTaskShareStore((s) => s.target);
  const taskShareHydrated = usePendingTaskShareStore((s) => s.hasHydrated);
  useAiConsentPrompt(hasHydrated && inviteHydrated && taskShareHydrated && hasOnboarded && !pendingInvite && !pendingJoin && !pendingTask);

  // Nothing below may run on either store's DEFAULTS. `persist` reads SecureStore asynchronously,
  // so for the first render or two every field is still its initial value — and BOTH redirects
  // below are decisions made from one. They fail in opposite directions, which is why they need
  // the same guard:
  //
  //   hasOnboarded  defaults false, so someone who onboarded months ago gets bounced into
  //                 /welcome — whose "Do you write code?" toggle then flips Code straight back
  //                 OFF the bar of the person who just switched it on.
  //   token         defaults null, so a pending invite is MISSED rather than acted on, and the
  //                 person who followed an invite link lands on the tabs instead of the invitation.
  //
  // Waiting on both, not just the first: the onboarding guard alone happens to give the invite
  // store a few frames to land, and relying on that is luck rather than design.
  //
  // Renders nothing rather than a spinner — this is a couple of frames under the splash screen,
  // and a flash of loading UI would be more noticeable than the wait.
  if (!hasHydrated || !inviteHydrated || !codingHydrated || !taskShareHydrated) return null;

  // Back to the invitation somebody opened while signed out. Signing in doesn't
  // navigate — Clerk flips `isSignedIn` and the root `Stack.Protected` rebuilds the
  // tree, so /invite is gone by the time there's an account to accept with. This is
  // the return leg; `pendingInviteStore` holds the token across it.
  //
  // Ahead of the welcome because it's the reason they installed the app. Onboarding
  // isn't skipped, just deferred — `hasOnboarded` is still false, so it fires the
  // next time anything lands on the tabs.
  if (pendingInvite) return <Redirect href={`/invite/${pendingInvite}`} />;
  if (pendingJoin) return <Redirect href={`/join/${pendingJoin}`} />;
  if (pendingTask) return <Redirect href={{ pathname: '/task/[id]', params: { id: pendingTask.taskId, ...(pendingTask.commentId ? { commentId: pendingTask.commentId } : {}) } }} />;

  // The one-time welcome, redirected to from HERE rather than from the root layout.
  // The root returns before its `Stack` renders, so a redirect there points at a
  // route that doesn't exist yet and lands on a blank screen — this sits inside the
  // navigator, where `/welcome` is real.
  //
  // On the tabs rather than on a screen deeper in, because the tabs are what you land
  // on and this has to be unavoidable: it asks the questions that only make sense
  // once. Code defaults off, so without it a developer never learns the switch exists.
  if (!hasOnboarded) return <Redirect href="/welcome" />;

  if (codingTarget && !segments.some(segment => segment === '(code)')) return <Redirect href="/(tabs)/(code)" />;

  return <TabShell />;
}

/**
 * Inside the provider so it can read room state for the accessory — `TabLayout` renders
 * `LucidProvider`, so it sits outside its own context and can't call `useLucid()` itself.
 */
function TabShell() {
  const pathname = usePathname();
  // Captured above the inflated provider below, so the bar positions against the *real* home
  // indicator rather than against its own reserved height.
  const realInsets = useSafeAreaInsets();
  const pressAct = useActStore((s) => s.press);
  const voiceMode = useEnvStore((s) => s.voiceMode);
  // Published by whichever chat screen is focused with a reply in flight; null the rest of the time.
  const stopChat = useChatStopStore((s) => s.onStop);
  const { sessions, viewing, needsAttention, activeRepo } = useLucid();
  // iPad uses a bottom bar with every destination visible in a wide window.
  const chromeMode = useChromeMode();
  const chrome = useChromeInsets();

  // The accessory's visibility was the parent's job under NativeTabs and still is: it shows only
  // while you're OFF a transcript (`viewing === null`), where it's a status line and a
  // tap-to-jump shortcut. On a transcript it duplicates the in-line thinking indicator.
  // `LucidAccessory` self-guards the empty case, but this gate is not its own — without it the
  // accessory reappears over the chat it's describing.
  const working = Object.entries(sessions).some(
    ([session, msgs]) =>
      session !== '' && msgs.some(isActiveTurn)
  );
  const attention = Array.from(needsAttention).some((s) => s !== '');
  // Worktrees run in the background; when one needs you, the accessory surfaces it from any tab.
  const worktreeNews = useWorktreeAttentionStore(worktreesHaveNews);
  // Conversation composers reserve the bar itself, so keep the status accessory out of their space.
  const showAccessory = viewing === null && !pathname.startsWith('/chat/') && (working || attention || worktreeNews);

  // Every tab scene runs full-height so content scrolls *behind* the translucent bar; each screen
  // reserves the bar's footprint itself (dashboard pads its ScrollView, the lists add a
  // `ListBottomInset` row, the chat takes a keyboard-aware bottom inset). The bottom safe-area
  // inset stays zeroed for RN children so they lay content all the way to the true bottom — behind
  // the bar — rather than stopping at the home indicator the full-height frame already spans. That
  // bleed is the point; the old per-scene frame-shortening made the bar read as a solid band.
  const sceneInsets = { ...realInsets, bottom: 0 };

  return (
    <View style={{ flex: 1 }}>
      {/* The scenes below get `bottom: 0` so their content bleeds behind the bar, which means
          nothing inside them can read the real inset any more. Anything reserving the bar's
          footprint needs it, so it is published separately. See `barInset.tsx`. */}
      <RealBottomInsetProvider value={realInsets.bottom}>
        <SafeAreaInsetsContext.Provider value={sceneInsets}>
          <Tabs
            // No per-scene frame-shortening: every scene runs full-height so its content scrolls
            // behind the translucent bar, and each screen reserves the bar's footprint itself (see
            // the note on `sceneInsets`). Shortening the frame used to be how the SwiftUI `Host`
            // screens kept their last row above the bar, but it also meant nothing ever rendered
            // behind the glass — the bar read as a solid band.
            screenOptions={{
              headerShown: false,
              // The rail floats over the scenes exactly as the bar does, so nothing is shortened
              // for it — the screens leave it room themselves, and this is where they all do it at
              // once. `sceneStyle` lands on the container react-navigation already wraps each
              // scene in, so it reaches the SwiftUI screens too: a `Host` reads UIKit's safe area
              // rather than RN's and cannot be told about the chrome, but it is still laid out
              // inside this box and simply comes out narrower. That is the whole reason this is
              // one line here instead of a leading inset threaded through ten screens.
              //
              // Padding rather than margin, so the scene still PAINTS full width and its
              // background bleeds under the glass — the same bleed the bottom bar gets, and
              // without it the rail would sit on a bare strip down the side of the screen.
              //
              // Zero unless there is a rail, so the phone layout is untouched.
              sceneStyle: { paddingLeft: chrome.left },
            }}
            tabBar={(props) => {
              // Both chromes take the same props, spread from one object rather than written out
              // twice: they are two layouts of one design, and a prop that reached only one of
              // them would show up as the rail quietly lacking a feature the bar has.
              const chromeProps = {
                state: props.state,
                navigation: props.navigation,
                insets: realInsets,
                // Only the env toggle hides this, and that's deliberate. The old FAB also hid
                // itself on Code (which has its own composer) and while the overlay was up, but
                // the capsule is structural now — anything that hides it per-route or per-state
                // resizes the row next to it. The overlay's scrim already covers the bar, and
                // Code's composer is a different control for a different session.
                //
                // It does change JOB, though: while a chat reply streams the capsule becomes that
                // turn's stop button. Voice is genuinely redundant there (a streaming screen has
                // its own composer mic) and a reachable interrupt is not, so for those seconds the
                // slot is worth more as stop. Both chromes render the capsule for either reason.
                showLucid: voiceMode,
                // Both modes open the pill: Fast acts on what you say, Chat asks Lucid.
                onLucidPress: pressAct,
                stopAction: stopChat,
                // `viewing` only covers the Main chat: a worktree chat sets it to null so Main's
                // replies still raise attention, which also let the accessory back in over that
                // chat. Any conversation open on Code hides it; the repo wheel at the root has
                // no repo and keeps it.
                accessory:
                  showAccessory &&
                  !(props.state.routes[props.state.index]?.name === '(code)' && activeRepo != null)
                    ? <LucidAccessory />
                    : null,
              };
              return chromeMode === 'rail' ? (
                <LucidSidebar {...chromeProps} />
              ) : (
                <LucidTabBar
                  key={chromeMode}
                  {...chromeProps}
                  showAllDestinations={chromeMode === 'expanded-bar'}
                />
              );
            }}>
            <Tabs.Screen name="(dashboard)" />
            {/* Still registered even though nothing gives Projects a slot by default. The
              bar builds itself from `useTabSlots` — the person's stored arrangement over
              the catalog — rather than from the navigator's route list, so a screen with
              no slot simply has no button. It has to stay declared here or the MenuPanel's
              `/projects` row would navigate nowhere. Being off the bar is also what puts it
              in `overflow`, so the chevron circle wears its icon when you're on it. */}
            <Tabs.Screen name="(projects)" />
            <Tabs.Screen name="(chat)" />
            <Tabs.Screen name="(code)" />
            <Tabs.Screen name="(search)" />
            {/* Only slotted on the bar for someone actually in an organization, but
              registered unconditionally: the navigator's route list can't depend on a
              query, and a screen with no slot simply has no button. */}
            <Tabs.Screen name="(team)" />
          </Tabs>
        </SafeAreaInsetsContext.Provider>
      </RealBottomInsetProvider>
      <ComputerUpdateBanner topInset={realInsets.top + 44} />
    </View>
  );
}
