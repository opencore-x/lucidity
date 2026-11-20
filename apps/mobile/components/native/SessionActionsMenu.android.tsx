import * as React from 'react';
import { useRouter } from 'expo-router';
import { useRepositoryRequestCount } from '@/hooks/useRepositoryRequestCount';
import { Linking, StyleSheet, View } from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';

import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { ATTENTION_YELLOW } from '@/lib/theme';
import { useColorScheme } from '@/hooks/useColorScheme';
import type { SessionActionsProps } from './sessionActions';

// Shared with the iOS file rather than copied — see sessionActions.ts. Re-exported here too, so
// the twin presents exactly the names the module it replaces does.
export {
  inPlaceSupportOf,
  type InPlaceSupport,
  type PrTarget,
} from './sessionActions';

/** Same footprint as the iOS glass circle, so the fab column measures the same on both. */
const FAB_DIAMETER = 56;
const FAB_ICON_SIZE = 24;

/**
 * Android twin of the session actions fab.
 *
 * `@expo/ui/community/menu` really is cross-platform — SwiftUI `Menu` on iOS, a Compose
 * `DropdownMenu` on Android, from one `actions` array — so this is the same menu rather than a
 * hand-rolled popover. What it is not is the same *shape*, and three things do not survive the
 * crossing:
 *
 * - No icons. The Compose `Icon` renders null for a bare SF Symbol string, the same trap that
 *   makes `lib/icons/sfToLucide.ts` necessary, and half a menu's rows carrying a glyph is worse
 *   than none. So the octocat and the git-pull-request mark are not drawn and `githubMarkUri` /
 *   `prMarkUri` go unread; the row titles carry it, which they already did.
 * - No section headers. Material's `DropdownMenu` has no title slot, so `displayInline`
 *   subactions render as divider-separated groups. The machine name that titles the workspace
 *   pair on iOS therefore has nowhere to go, and the group reads as two plain rows.
 * - No compact icon row. SwiftUI's `ControlGroup` collapses Close · Clear · Share into three
 *   glyphs on one row; here they are three ordinary rows, which is the Android idiom for an
 *   overflow menu anyway.
 *
 * The radio pair becomes a checkmark on the live row (`state: 'on'`), which is what a Material
 * menu uses for a chosen option — a filled-versus-empty disc drawn in the title would be an iOS
 * impression, and the trailing tick is the local spelling of the same fact.
 *
 * The trigger takes `cardRaised` (Material `surfaceContainerHigh`), opaque on purpose: this
 * circle floats over a scrolling transcript, and opacity is what stops text garbling through it.
 */
export function SessionActionsMenu({
  githubBase,
  pr,
  onShare,
  onClear,
  clearLabel = 'Clear',
  clearDisabled = false,
  onSettings,
  onClose,
  closeLabel = 'Close',
}: SessionActionsProps) {
  const router = useRouter();
  const pendingRequests = useRepositoryRequestCount();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const prNumber = pr?.number;
  const prOpen = prNumber != null;

  const actions = React.useMemo<MenuAction[]>(() => {
    const items: MenuAction[] = [];

    // Jump to the repo on GitHub, because navigating there in the GitHub app is painfully slow.
    // Repository and Issues open the web pages, which need the base URL the daemon derives from
    // the repo's `origin` remote; until that arrives — an older daemon, or a repo with no
    // github.com remote — they're disabled rather than hidden, so the menu keeps a stable shape.
    // Pull requests opens the in-app list (fast, and every row deep-links to GitHub).
    const github: MenuAction[] = [
      { id: 'repo', title: 'Repository', attributes: { disabled: !githubBase } },
    ];
    if (pr) {
      // Abbreviated once a number is appended: "Pull requests · #191" is wide enough to wrap onto
      // a second line, and a menu row that reflows as PRs open and close makes the whole menu
      // change height. "Pull requests" alone fits, so only the numbered form contracts.
      github.push({ id: 'pr', title: prOpen ? `PR · #${prNumber}` : 'Pull requests' });
    }
    github.push({ id: 'issues', title: 'Issues', attributes: { disabled: !githubBase } });
    items.push({ id: 'github', title: 'GitHub', displayInline: true, subactions: github });
    if (onSettings) items.push({ id: 'settings', title: 'Repo settings' });
    items.push({ id: 'requests', title: `Repository requests${pendingRequests ? ` · ${pendingRequests}` : ''}` });

    const trailing: MenuAction[] = [];
    if (onClear) trailing.push({ id: 'clear', title: clearLabel, attributes: { disabled: clearDisabled } });
    trailing.push({ id: 'share', title: 'Share' });
    if (onClose) trailing.push({ id: 'close', title: closeLabel, attributes: { destructive: true } });
    items.push({ id: 'session', title: 'Session', displayInline: true, subactions: trailing });

    return items;
  }, [githubBase, pr, prOpen, prNumber, onClear, onClose, onSettings, closeLabel, clearLabel, clearDisabled, pendingRequests]);

  const onPressAction = React.useCallback(
    ({ nativeEvent }: { nativeEvent: { event: string } }) => {
      switch (nativeEvent.event) {
        case 'requests':
          router.push('/repository-requests');
          return;
        case 'repo':
          if (githubBase) void Linking.openURL(githubBase);
          return;
        case 'pr':
          pr?.onPress();
          return;
        case 'issues':
          if (githubBase) void Linking.openURL(`${githubBase}/issues`);
          return;
        case 'settings':
          onSettings?.();
          return;
        case 'clear':
          if (!clearDisabled) onClear?.();
          return;
        case 'share':
          onShare();
          return;
        case 'close':
          onClose?.();
          return;
      }
    },
    [githubBase, pr, onClear, onSettings, onShare, onClose, clearDisabled, router]
  );

  return (
    <MenuView
      actions={actions}
      onPressAction={onPressAction}>
      {/* A plain View, not a Pressable: MenuView already wraps the trigger in its own Pressable,
          and a second one here would claim the touch and the menu would never open. That also
          costs the ripple a control like this would normally get — elevation and the menu itself
          opening are the whole feedback. */}
      <View accessible accessibilityRole="button" accessibilityLabel="Session actions"
        style={[styles.fab, { backgroundColor: SURFACES[scheme].cardRaised }]}>
        {/* Yellow means the same thing here as on iOS and on the session switcher: something in
            this menu wants you. Otherwise the neutral accent, which on the greyscale Android
            palette is white on dark and black on light. */}
        <SfIcon
          name="ellipsis"
          size={FAB_ICON_SIZE}
          color={prOpen || pendingRequests > 0 ? ATTENTION_YELLOW : ANDROID_ACCENT[scheme]}
        />
      </View>
    </MenuView>
  );
}

const styles = StyleSheet.create({
  fab: {
    width: FAB_DIAMETER,
    height: FAB_DIAMETER,
    borderRadius: FAB_DIAMETER / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
});
