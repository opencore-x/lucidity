import * as React from 'react';
import { Platform } from 'react-native';
import {
  Flag,
  Folder,
  FolderKanban,
  LayoutGrid,
  ListTodo,
  MessagesSquare,
  Mic,
  NotebookText,
  Settings,
  StickyNote,
  Sun,
  Terminal,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import { useOrganizations } from '@/hooks/useOrganizations';
import {
  computeSlotGeometry,
  EXPANDED_BAR_SLOT_WIDTH,
  useBarMetrics,
  type SlotGeometry,
} from '@/components/tabbar/barGeometry';
import { ICON_PADDING } from '@/components/tabbar/theme';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
// Type-only, so nothing from @expo/ui is pulled into the React Native tab bar at runtime. Derived
// from the component rather than imported from `sf-symbols-typescript` directly: that package is
// @expo/ui's own dependency and only resolves here because pnpm happens to hoist it, which is the
// same footgun as the config plugins' undeclared requires.
import type { Image } from '@expo/ui/swift-ui';

/**
 * Every destination that can hold a tab slot or a menu row.
 *
 * There are two kinds here and the difference is not cosmetic — it decides how you navigate to one
 * and how you tell you're standing on it:
 *
 *   `route` only   a tab group whose screen is `index.tsx`, so the group's segment is stripped and
 *                  its path is bare `/`. `(dashboard)`, `(code)`, `(search)` and `(team)` are ALL
 *                  `/`, so a path can never identify them — they're navigated and matched by route
 *                  NAME.
 *   `href`         anything with a path of its own. Either a tab group with a named screen
 *                  (`(chat)/chat.tsx` → `/chat`) or a screen pushed inside one (`/today`, `/notes`
 *                  and `/milestones` all live in the `(dashboard)` stack). These are matched by
 *                  pathname, which is more specific than the route name and so is checked first —
 *                  standing on `/today` leaves `(dashboard)` focused, and matching by name would
 *                  light Dash instead.
 *
 * A destination with both is a tab group with a named screen: `route` is how it's navigated (that
 * keeps the pop-to-top behaviour a tab press should have) and `href` is how it's recognised.
 *
 * `key` is what gets persisted, so it must outlive any route rename. Retiring a destination is
 * therefore safe — `useTabSlots` drops keys it can't resolve, so a stale entry in someone's stored
 * bar becomes a no-op rather than an empty slot.
 *
 * Order here is the order the EDITOR lists them in, and the default order of a fresh bar. It is no
 * longer the order of the bar itself — that's `barSlots` in `navPrefsStore`, which is the person's.
 */
export type TabDestination = {
  key: string;
  label: string;
  /** Drawn on the bar and in its preview. */
  icon: LucideIcon;
  /**
   * The same destination as an SF Symbol, for the editor's grouped list.
   *
   * Two icon sets for one thing is not duplication for its own sake — the editor's rows are a
   * SwiftUI `List`, and getting a lucide glyph into one means an `RNHostView` per row. The bar is
   * React Native and can't take an SF Symbol. So each side draws in its own idiom, and the preview
   * is what guarantees you see the real glyph before you commit to an arrangement.
   *
   * Typed to the real symbol union rather than `string`, because a misspelled SF Symbol draws
   * nothing at all and says nothing about why.
   */
  sfSymbol: NonNullable<React.ComponentProps<typeof Image>['systemName']>;
  /** expo-router segment, for a destination that is a tab group. Navigated by name. */
  route?: string;
  /** Full path, for anything that has one. Used for navigation when there's no `route`, and for
   *  active-slot matching either way. */
  href?: string;
  /**
   * Can be reordered but not taken off the bar. Only the Dashboard: it's the app's landing and the
   * one destination that should never need looking for. Everything else is the person's to move.
   */
  pinned?: boolean;
  /**
   * Only offered to people it means something to. Team is nothing to the person in
   * no organization, which is almost everybody — a slot that leads to "you are not
   * in an organization" is worse than no slot.
   */
  needsOrg?: boolean;
};

export const TAB_DESTINATIONS: readonly TabDestination[] = [
  {
    key: 'dash',
    label: 'Dash',
    icon: LayoutGrid,
    sfSymbol: 'square.grid.2x2.fill',
    route: '(dashboard)',
    pinned: true,
  },
  { key: 'code', label: 'Code', icon: Terminal, sfSymbol: 'terminal.fill', route: '(code)' },
  {
    key: 'chat',
    label: 'Messages',
    icon: MessagesSquare,
    sfSymbol: 'bubble.left.and.bubble.right.fill',
    route: '(chat)',
    href: '/chat',
  },
  // `key` stays 'search' even though nothing about this says search any more — it's what's
  // persisted in `barSlots`, and a rename would drop the slot off the bar of everyone who
  // already has one. The screen is the Tasks landing now (shortcuts, capture, recents);
  // search is one of the things it does rather than the whole of it.
  { key: 'search', label: 'Tasks', icon: ListTodo, sfSymbol: 'checklist', route: '(search)' },
  // Procurement and standups used to live four taps down, under Settings →
  // Organizations → the org. Nobody discovers a daily surface in settings, so the
  // things a team does every morning get a slot on the bar instead.
  {
    key: 'team',
    label: 'Teams',
    icon: Users,
    sfSymbol: 'person.2.fill',
    route: '(team)',
    needsOrg: true,
  },
  // Everything below was menu-only and fixed there. They're candidates for a slot now for the same
  // reason Code is a candidate for the menu: which of these you touch daily is not something the
  // app can know. Today and Notes in particular are for a lot of people the whole app.
  { key: 'today', label: 'Today', icon: Sun, sfSymbol: 'sun.max.fill', href: '/today' },
  {
    key: 'projects',
    label: 'Projects',
    icon: Platform.OS === 'ios' ? Folder : FolderKanban,
    sfSymbol: 'folder.fill',
    route: '(projects)',
    href: '/projects',
  },
  {
    key: 'milestones',
    label: 'Milestones',
    icon: Flag,
    sfSymbol: 'flag.fill',
    href: '/milestones',
  },
  {
    key: 'notes',
    label: 'Notes',
    icon: Platform.OS === 'ios' ? StickyNote : NotebookText,
    sfSymbol: Platform.OS === 'ios' ? 'note' : 'note.text',
    href: '/notes',
  },
  // The only destination outside the tab navigator entirely (`app/journal/`), so reaching it covers
  // the bar rather than switching it. A slot for it is a shortcut out, and it never reads as active.
  { key: 'journal', label: 'Journal', icon: Mic, sfSymbol: 'mic.fill', href: '/journal' },
];

export type TabSlots = {
  /** What's on the bar, in the person's order. */
  destinations: readonly TabDestination[];
  /** One key per visible destination, with a trailing `null` only for the compact bar's menu. */
  slotKeys: readonly (string | null)[];
  geometry: SlotGeometry;
  /** Everything applicable that isn't on the bar — the overflow menu's rows, in catalog order. */
  overflow: readonly TabDestination[];
  /**
   * Everything that applies to this person, on the bar or not — what the editor lists. A
   * row for a destination they can't reach is a row that does nothing.
   */
  applicable: readonly TabDestination[];
};

/**
 * Which slots are on the bar right now, and what the geometry that follows from their count is.
 *
 * Not everyone here is a developer — someone at Neucleosoft filing a purchase request has a quarter
 * of their tab bar pointing at a terminal, and someone who lives in Today has to go through a menu
 * to reach it. Taking a slot off moves it to the overflow menu rather than removing it, so every
 * arrangement keeps everything reachable and the decision is cheap to reverse.
 */
export function useTabSlots(showAllDestinations = false): TabSlots {
  const barSlots = useNavPrefsStore((s) => s.barSlots);
  const { data: orgs = [] } = useOrganizations();
  const inOrg = orgs.length > 0;
  // Live, so a rotation or a Split View resize re-spaces the slots instead of leaving the drag
  // hit-testing a pill width that no longer exists.
  const { pillWidth } = useBarMetrics();

  return React.useMemo(() => {
    // An org-only destination isn't off the bar for someone with no org, it doesn't
    // apply — so it gets no slot AND no overflow row, rather than a menu entry
    // that leads nowhere.
    const applicable = TAB_DESTINATIONS.filter((d) => !d.needsOrg || inOrg);
    const byKey = new Map(applicable.map((d) => [d.key, d]));

    // Resolved through the catalog rather than trusted: a key that no longer names a destination
    // (retired, renamed, or org-only for someone who has since left the org) drops out here instead
    // of becoming a slot with nothing in it.
    const preferred = barSlots
      .map((key) => byKey.get(key))
      .filter((d): d is TabDestination => d !== undefined);

    const onBar = new Set(preferred.map((d) => d.key));
    // Catalog order, not bar order — the menu is a stable list to scan, so a row shouldn't move
    // because you reordered something else.
    const remaining = applicable.filter((d) => !onBar.has(d.key));
    // Keep the saved order first without changing compact-bar preferences. Settings replaces
    // the menu's settings shortcut when every destination is directly visible.
    const destinations: TabDestination[] = showAllDestinations
      ? [
          ...preferred,
          ...remaining,
          {
            key: 'settings',
            label: 'Settings',
            icon: Settings,
            sfSymbol: 'gearshape.fill',
            href: '/settings',
          },
        ]
      : preferred;
    const overflow = showAllDestinations ? [] : remaining;

    const slotKeys = showAllDestinations
      ? destinations.map((d) => d.key)
      : [...destinations.map((d) => d.key), null];
    return {
      destinations,
      slotKeys,
      geometry: computeSlotGeometry(
        slotKeys,
        showAllDestinations
          ? Math.min(pillWidth, slotKeys.length * EXPANDED_BAR_SLOT_WIDTH + 2 * ICON_PADDING)
          : pillWidth
      ),
      overflow,
      applicable,
    };
  }, [barSlots, inOrg, pillWidth, showAllDestinations]);
}
