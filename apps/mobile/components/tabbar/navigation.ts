import * as React from 'react';
import { usePathname, useRouter } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';

import type { TabDestination } from '@/hooks/useTabSlots';

/**
 * How the tab chrome decides where you are and how it takes you somewhere else.
 *
 * Neutral to the chrome's shape, and that is the point: `LucidTabBar` and `LucidSidebar` are two
 * layouts of one design, and this is the half of them that is not a layout at all. Both the
 * matching rule below and the navigation rule under it are subtle enough that a second copy would
 * drift within a release and the drift would present as "the wrong tab lights up on iPad", which
 * points at the rail rather than at the copy.
 */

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

/**
 * One entry point for every way you can reach a destination — a slot tap, a drag committed on the
 * pill, a menu row, a rail row — so the two kinds of destination stay one concept at every call
 * site.
 *
 * A tab group is switched by route NAME, because its segment is stripped from the URL:
 * `(code)/index.tsx` and `(search)/index.tsx` are both `/`, so there is no path that means "the
 * Code tab". Anything else has a real path and is navigated to.
 *
 * `onBeforeNavigate` runs unconditionally and first, ahead of every early return below. That
 * ordering is load-bearing rather than tidy: it is where the chrome dismisses whatever overlay it
 * has open, and each early return here is a path that would otherwise strand one. The bar's
 * screen-tall backdrop stayed mounted over the screen it had just navigated to and ate every
 * touch, which rendered perfectly and responded to nothing.
 */
export function useDestinationNavigator({
  state,
  navigation,
  onBeforeNavigate,
}: {
  state: BottomTabBarProps['state'];
  navigation: BottomTabBarProps['navigation'];
  onBeforeNavigate?: () => void;
}): (d: TabDestination) => void {
  const pathname = usePathname();
  const router = useRouter();
  const { routes, index } = state;

  return React.useCallback(
    (d: TabDestination) => {
      onBeforeNavigate?.();

      const route = d.route ? routes.find((r) => r.name === d.route) : undefined;
      if (!route) {
        // `navigate` rather than `push`: hopping Today → Notes → Today would otherwise stack three
        // deep, so back needed as many presses as you'd made hops — which reads as a dead button.
        if (!d.href || pathname === d.href) return;
        router.navigate(d.href as Parameters<typeof router.navigate>[0]);
        return;
      }

      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (event.defaultPrevented) return;

      if (routes[index]?.key === route.key) {
        // Already the focused tab, where `navigate` is a no-op. Today/Milestones/Notes are pushed
        // *inside* the dashboard stack, so parking on one leaves `(dashboard)` focused and tapping
        // Dash did nothing at all, forever — the "it never navigates back to Dashboard" report.
        // Popping the nested stack is what a stock tab bar does with a press on the active tab.
        //
        // The action is written out rather than built with `StackActions.popToTop()` because
        // expo-router re-exports `StackRouter` but not `StackActions`. `target` pins it to this
        // tab's own stack, so an untargeted dispatch can't bubble up and pop the root instead.
        const nestedKey = route.state?.key;
        if (nestedKey && (route.state?.index ?? 0) > 0) {
          navigation.dispatch({ type: 'POP_TO_TOP', target: nestedKey });
        }
        return;
      }
      navigation.navigate(route.name);
    },
    [navigation, routes, index, onBeforeNavigate, router, pathname]
  );
}
