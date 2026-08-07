import * as React from 'react';
import { LayoutGrid, Terminal, MessagesSquare, Search, type LucideIcon } from 'lucide-react-native';
import { computeSlotGeometry, type SlotGeometry } from '@/components/tabbar/constants';
import { useNavPrefsStore } from '@/stores/navPrefsStore';

/**
 * Every destination that can hold a tab slot, in bar order.
 *
 * `route` is the expo-router segment, and it's the ONLY handle — a tab group's segment is stripped
 * from the URL, so `(code)/index.tsx` and `(search)/index.tsx` are both `/` and there is no path
 * that means "the Code tab". Anything reaching one of these switches tabs by name.
 *
 * Order here is the order on the bar and the order in Settings — Dash first because it's the
 * landing, Search last because it's the one people reach for deliberately.
 */
export type TabDestination = {
  route: string;
  label: string;
  icon: LucideIcon;
  /** Can't be turned off. Somewhere has to stay reachable when everything else is hidden. */
  required?: boolean;
};

export const TAB_DESTINATIONS: readonly TabDestination[] = [
  { route: '(dashboard)', label: 'Dash', icon: LayoutGrid, required: true },
  { route: '(code)', label: 'Code', icon: Terminal },
  { route: '(chat)', label: 'Chat', icon: MessagesSquare },
  { route: '(search)', label: 'Search', icon: Search },
];

export type TabSlots = {
  /** Visible destinations, bar order. */
  destinations: readonly TabDestination[];
  /** The same list plus a trailing `null` for the chevron circle — what geometry is computed from. */
  slotRoutes: readonly (string | null)[];
  geometry: SlotGeometry;
  /** Destinations turned off, so the overflow menu can carry a row for each. */
  hidden: readonly TabDestination[];
};

/**
 * Which slots are on the bar right now.
 *
 * Not everyone here is a developer — someone at Neucleosoft filing a purchase request has a quarter
 * of their tab bar pointing at a terminal. Turning a slot off moves it to the overflow menu rather
 * than removing it, so the decision is cheap to reverse and nothing becomes unreachable.
 */
export function useTabSlots(): TabSlots {
  const hiddenRoutes = useNavPrefsStore((s) => s.hiddenTabRoutes);

  return React.useMemo(() => {
    const destinations = TAB_DESTINATIONS.filter(
      (d) => d.required || !hiddenRoutes.includes(d.route)
    );
    const hidden = TAB_DESTINATIONS.filter(
      (d) => !d.required && hiddenRoutes.includes(d.route)
    );
    const slotRoutes = [...destinations.map((d) => d.route), null];
    return { destinations, slotRoutes, geometry: computeSlotGeometry(slotRoutes), hidden };
  }, [hiddenRoutes]);
}
