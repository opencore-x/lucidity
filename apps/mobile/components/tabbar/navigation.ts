import * as React from 'react';
import { Keyboard } from 'react-native';
import { useRouter } from 'expo-router';
import { getFocusedRouteNameFromRoute } from 'expo-router/react-navigation';
import type { BottomTabBarProps } from 'expo-router/js-tabs';

import type { TabDestination } from '@/hooks/useTabSlots';

// The global URL can lag a tab switch. Read both the group and its visible
// child from the same navigation snapshot, including an unmounted deep link.
export function tabPath(state: BottomTabBarProps['state']): string {
  const child = getFocusedRouteNameFromRoute(state.routes[state.index]);
  return child && child !== 'index' ? `/${child}` : '/';
}

/**
 * Which destination in `list` you are standing on, or -1.
 *
 * Order matters and is the whole subtlety. A path is more specific than a route name — `/today`
 * lives inside the `(dashboard)` stack, so standing on it leaves `(dashboard)` focused, and a
 * name-first check would light Dash while you were plainly somewhere else. So: paths first, names
 * only as the fallback for the destinations that share the bare `/`.
 *
 * Callers that split their destinations into shown and hidden groups (the bar does; the rail shows
 * everything) pass the concatenation and compare the result against the first group's length. That
 * is equivalent to checking each group in turn, because `findIndex` reaches the first group first,
 * and it keeps the path-before-name ordering across both.
 */
export function findDestination(
  pathname: string,
  activeName: string | undefined,
  list: readonly TabDestination[]
): number {
  const destinationPath = pathname === '/due-today' || pathname === '/plan' ? '/today' : pathname;
  const byPath = list.findIndex((d) => d.href === destinationPath);
  if (byPath >= 0) return byPath;

  // Only reached for the destinations whose path is bare `/`, where the route name is the one
  // handle there is. Guarded on `!d.href` so a named-screen group (Chat, Projects) can't win here
  // on a path that already failed to match it above.
  if (activeName) {
    const byName = list.findIndex((d) => d.route === activeName && !d.href);
    if (byName >= 0) return byName;
    return list.findIndex((d) => d.route === activeName);
  }
  return -1;
}

const dashboardPages = new Set(['/notes', '/today', '/milestones']);

export function useDestinationNavigator({
  navigation,
  onBeforeNavigate,
}: {
  navigation: BottomTabBarProps['navigation'];
  onBeforeNavigate?: () => void;
}): (d: TabDestination) => void {
  const router = useRouter();

  return React.useCallback(
    (d: TabDestination) => {
      // Close the menu even on a cancelled or repeated press.
      onBeforeNavigate?.();
      const state = navigation.getState();
      const route = state.routes.find((r) => r.name === d.route);
      if (!route) {
        if (!d.href) return;
        Keyboard.dismiss();
        if (dashboardPages.has(d.href)) {
          // Use the same synchronous tab navigator for both directions. A queued
          // URL navigation could otherwise land after a newer Dash press.
          navigation.navigate('(dashboard)', {
            screen: d.href.slice(1),
            initial: false,
            pop: true,
            merge: true,
          });
        } else {
          router.navigate(d.href as Parameters<typeof router.navigate>[0]);
        }
        return;
      }

      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (event.defaultPrevented) return;

      const focused = state.routes[state.index].key === route.key;
      const root = d.href?.slice(1) ?? 'index';
      const child = getFocusedRouteNameFromRoute(route);
      if (!focused || (child && child !== root)) Keyboard.dismiss();
      if (!focused && route.name !== '(dashboard)') {
        // Resume other tabs where they were left, including Code drafts.
        navigation.navigate(route.name);
        return;
      }

      // A tab may have opened directly on Notes, with no index below it.
      // Only rebuild that stack when the root is missing. Otherwise pop to
      // the existing screen so its key, params and scroll position survive.
      // Before the child has published state, a screen param normally
      // replaces the initial screen. initial: false keeps it underneath.
      const missingRoot = route.state
        ? !route.state.routes.some((r) => r.name === root)
        : child &&
          child !== root &&
          route.params &&
          !('initial' in route.params && route.params.initial === false);
      if (focused && (route.state?.index ?? 0) > 0) {
        // Native Stack schedules its own pop on the next frame. Don't let
        // that second pop undo a subsequent selection.
        event.preventDefault();
      }
      navigation.navigate(
        route.name,
        missingRoot
          ? { state: { routes: [{ name: root }] } }
          : { screen: root, pop: true, merge: true }
      );
    },
    [navigation, onBeforeNavigate, router]
  );
}
