import * as React from 'react';
import * as Lucide from 'lucide-react-native';

import { AppleMark } from '@/components/native/AppleMark';

/**
 * SF Symbol name to a lucide icon, for the Android side of the app.
 *
 * WHY THIS IS HAND-WRITTEN. `@expo/ui`'s universal `Icon` reads as though it solves this:
 * the docs say it maps SF Symbols to Material Symbols automatically. It does not.
 * `Icon/index.android.tsx` returns undefined for a bare string name and renders **null**,
 * so every symbol site would silently draw nothing. There is no automatic path.
 *
 * The pairs are chosen by MEANING, not by shape. `chevron.right` is a disclosure
 * indicator, and `ChevronRight` happens to be both; `rectangle.portrait.and.arrow.right`
 * is sign-out, so it is `LogOut` rather than anything rectangular. Where Apple encodes
 * state in a `.fill` variant and lucide has no filled twin, the outline stands in and the
 * caller carries the state some other way, usually colour.
 *
 * An unmapped name WARNS, it does not throw. It used to throw in `__DEV__` on the theory that
 * a silent hole is worse than a loud failure, and that was wrong in the worst way: `tray.fill`
 * took the whole Tasks screen down, and the blank screen that resulted was far harder to read
 * than a missing glyph would have been. A missing icon must never be the reason a screen fails
 * to render.
 *
 * The strictness moved to where it belongs, `pnpm check-android`, which sweeps every
 * `systemName` and `systemImage` in the app and fails on anything this map does not know. That
 * catches the hole before it ships without ever taking a screen with it.
 */
/**
 * Structural rather than `typeof Lucide.Circle`, because not every entry is a lucide icon. A
 * brand mark has to be the real artwork (see `apple.logo` below), and the only thing this map
 * needs from an entry is that it draws at a size in a colour.
 */
type LucideIcon = React.ComponentType<{ size?: number; color?: string }>;

const MAP: Record<string, LucideIcon> = {
  desktopcomputer: Lucide.Monitor,
  ipad: Lucide.Tablet,
  // navigation and disclosure
  'chevron.right': Lucide.ChevronRight,
  'chevron.left': Lucide.ChevronLeft,
  'chevron.up': Lucide.ChevronUp,
  'chevron.down': Lucide.ChevronDown,
  'chevron.up.chevron.down': Lucide.ChevronsUpDown,
  'arrow.down': Lucide.ArrowDown,
  'arrow.up': Lucide.ArrowUp,
  'arrow.down.circle': Lucide.ArrowDownCircle,
  'arrow.up.circle.fill': Lucide.ArrowUpCircle,
  'arrow.up.right': Lucide.ArrowUpRight,
  'arrow.right.to.line': Lucide.ArrowRightToLine,
  'line.3.horizontal': Lucide.Menu,
  ellipsis: Lucide.Ellipsis,
  'ellipsis.circle': Lucide.CircleEllipsis,

  // state and confirmation
  checkmark: Lucide.Check,
  'checkmark.circle.fill': Lucide.CircleCheck,
  'checkmark.circle': Lucide.CircleCheck,
  xmark: Lucide.X,
  'xmark.circle.fill': Lucide.CircleX,
  'circle.fill': Lucide.Circle,
  'exclamationmark.circle': Lucide.CircleAlert,
  'exclamationmark.circle.fill': Lucide.CircleAlert,
  'info.circle': Lucide.Info,
  'questionmark.circle': Lucide.CircleHelp,
  info: Lucide.Info,
  'exclamationmark.triangle.fill': Lucide.TriangleAlert,

  // actions
  plus: Lucide.Plus,
  minus: Lucide.Minus,
  'plus.circle.fill': Lucide.CirclePlus,
  'minus.circle.fill': Lucide.CircleMinus,
  trash: Lucide.Trash2,
  pencil: Lucide.Pencil,
  eraser: Lucide.Eraser,
  link: Lucide.Link,
  'square.and.arrow.up': Lucide.Share2,
  'doc.on.doc': Lucide.Copy,
  'doc.on.clipboard': Lucide.ClipboardCopy,
  'paperplane.fill': Lucide.Send,
  repeat: Lucide.Repeat,
  'arrow.clockwise': Lucide.RefreshCw,
  'arrow.triangle.2.circlepath': Lucide.RefreshCcw,
  // Sign out, not a rectangle. The SF name describes the drawing, the icon means the verb.
  'rectangle.portrait.and.arrow.right': Lucide.LogOut,
  'iphone.and.arrow.forward': Lucide.SmartphoneNfc,

  // playback and voice
  'play.circle.fill': Lucide.CirclePlay,
  'play.fill': Lucide.Play,
  'forward.end': Lucide.SkipForward,
  'stop.fill': Lucide.Square,
  'stop.circle.fill': Lucide.CircleStop,
  waveform: Lucide.AudioLines,
  guitar: Lucide.Guitar,
  'speaker.slash.fill': Lucide.VolumeX,

  // objects and places
  applewatch: Lucide.Watch,
  calendar: Lucide.Calendar,
  clock: Lucide.Clock,
  'clock.arrow.circlepath': Lucide.History,
  'bolt.fill': Lucide.Zap,
  folder: Lucide.Folder,
  'folder.fill': Lucide.Folder,
  flag: Lucide.Flag,
  'flag.fill': Lucide.Flag,
  target: Lucide.Target,
  'mic.fill': Lucide.Mic,
  'doc.text': Lucide.FileText,
  paperclip: Lucide.Paperclip,
  'lock.shield': Lucide.ShieldCheck,
  envelope: Lucide.Mail,
  at: Lucide.AtSign,
  'list.bullet': Lucide.List,
  'arrow.left.arrow.right': Lucide.ArrowLeftRight,
  'text.alignleft': Lucide.AlignLeft,
  'square.stack': Lucide.Layers,
  tray: Lucide.Inbox,
  'tray.full': Lucide.Inbox,
  archivebox: Lucide.Archive,
  'chart.bar': Lucide.ChartColumn,
  'shippingbox.fill': Lucide.Package,
  paintpalette: Lucide.Palette,
  camera: Lucide.Camera,
  'photo.on.rectangle': Lucide.Images,
  'character.cursor.ibeam': Lucide.TextCursorInput,
  'circle.hexagongrid.fill': Lucide.Hexagon,

  // people and org
  person: Lucide.UserRound,
  'person.2.fill': Lucide.Users,
  'person.badge.plus': Lucide.UserPlus,
  'person.crop.circle': Lucide.CircleUser,
  'hand.raised': Lucide.Hand,
  'person.crop.circle.badge.plus': Lucide.UserPlus,
  'person.crop.circle.badge.minus': Lucide.UserMinus,
  'person.crop.circle.badge.exclamationmark': Lucide.UserRoundX,
  'person.crop.circle.badge.checkmark': Lucide.UserRoundCheck,
  'building.2': Lucide.Building2,
  'square.grid.2x2.fill': Lucide.LayoutGrid,
  terminal: Lucide.Terminal,
  'terminal.fill': Lucide.Terminal,
  checklist: Lucide.ListTodo,
  'note.text': Lucide.NotebookText,
  note: Lucide.StickyNote,
  book: Lucide.BookOpen,
  'building.2.fill': Lucide.Building2,

  // weather and light, used by the Deck cards and the theme toggle
  'sun.max.fill': Lucide.Sun,
  'moon.fill': Lucide.Moon,
  sparkles: Lucide.Sparkles,
  brain: Lucide.Brain,

  // messaging and alerts
  bell: Lucide.Bell,
  'bell.fill': Lucide.Bell,
  'bubble.left': Lucide.MessageCircle,
  'bubble.left.and.bubble.right.fill': Lucide.MessagesSquare,
  'bubble.left.and.bubble.right': Lucide.MessagesSquare,

  // system and connectivity
  gearshape: Lucide.Settings,
  'gearshape.fill': Lucide.Settings,
  laptopcomputer: Lucide.Laptop,
  icloud: Lucide.Cloud,
  iphone: Lucide.Smartphone,
  'antenna.radiowaves.left.and.right': Lucide.RadioTower,
  'gearshape.2.fill': Lucide.Settings2,
  lock: Lucide.Lock,
  'lock.fill': Lucide.Lock,
  'key.fill': Lucide.Key,
  'wifi.slash': Lucide.WifiOff,

  // code
  'chevron.left.forwardslash.chevron.right': Lucide.Code,
  'arrow.triangle.pull': Lucide.GitPullRequest,
  // NOT `Lucide.Apple` — that is a piece of fruit. Apple's Sign in with Apple guidelines require
  // their own mark, and iOS is already drawing the genuine one via the `apple.logo` SF Symbol.

  // Swept out of every `systemName` and `systemImage` in the app: ten symbols were reaching
  // the lookup unmapped, and `tray.fill` alone was taking the whole Tasks screen down.
  globe: Lucide.Globe,
  map: Lucide.Map,
  number: Lucide.Hash,
  stethoscope: Lucide.Stethoscope,
  ladybug: Lucide.Bug,
  'checkmark.seal': Lucide.BadgeCheck,
  'speaker.wave.2.fill': Lucide.Volume2,
  // An empty tray is the "nothing here" glyph, so Inbox rather than anything box-shaped.
  'tray.fill': Lucide.Inbox,
  // A branch in the version-control sense, not a plant.
  'arrow.triangle.branch': Lucide.GitBranch,
  'doc.text.magnifyingglass': Lucide.FileSearch,
  // The little ring that carries an issue's state on the Code screen.
  'smallcircle.circle': Lucide.CircleDot,
  // A panel docked to the bottom third of the screen: the tab bar preview in Settings.
  'rectangle.bottomthird.inset.filled': Lucide.PanelBottom,
  circle: Lucide.Circle,
  // Three the sweep found only once it learned to read a ternary's branches: each of these is
  // named on a live conditional and none had ever been checked.
  'mic.circle.fill': Lucide.Mic,
  'exclamationmark.triangle': Lucide.TriangleAlert,
  'bell.badge': Lucide.BellDot,
  'clock.badge.exclamationmark': Lucide.ClockAlert,
  // Three more that only ever appear inside a ternary, so nothing saw them until the checker
  // learned to read expressions.
  'person.crop.circle.fill': Lucide.CircleUserRound,
  'arrow.turn.down.right': Lucide.CornerDownRight,
  // The filled ring of a chosen radio option.
  'largecircle.fill.circle': Lucide.CircleDot,
  paperplane: Lucide.Send,
  'calendar.badge.minus': Lucide.CalendarMinus,
  'arrow.uturn.backward': Lucide.Undo2,
  'arrowshape.turn.up.left': Lucide.Reply,
  'apple.logo': AppleMark,
};

/** Every SF Symbol name this map knows. Used by the coverage test. */
export const MAPPED_SYMBOLS = Object.keys(MAP);

/**
 * Same lookup, but never throws and warns once per unmapped name.
 *
 * For the fallback shim (`shims/swift-ui`), which renders whatever SwiftUI markup a
 * not-yet-ported screen happens to contain. That markup reaches for symbols nobody has
 * triaged yet, so the strict `iconFor` would take the screen down for a missing glyph —
 * the opposite of what a fallback is for. A hand-written twin still uses `iconFor` and
 * still breaks loudly, which is where the strictness earns its keep.
 */
export function iconForLenient(systemName: string): LucideIcon {
  const icon = MAP[systemName];
  if (icon) return icon;
  if (__DEV__ && !warned.has(systemName)) {
    warned.add(systemName);
    console.warn(`[sfToLucide] unmapped SF Symbol "${systemName}", drawing a dot instead.`);
  }
  return Lucide.Circle;
}

const warned = new Set<string>();

export function iconFor(systemName: string): LucideIcon {
  return iconForLenient(systemName);
}

/**
 * Renders the lucide icon for an SF Symbol name.
 *
 * Prefer this over calling `iconFor` and rendering the result yourself. Assigning the
 * lookup to a capitalized local and rendering `<Icon />` trips the React Compiler with
 * "Cannot create components during render", which is an eslint ERROR here and blocks the
 * commit. The function returns an existing component rather than creating one, but the
 * rule cannot see that, and this wrapper sidesteps the argument entirely.
 */
/**
 * SF Symbols whose whole job is a solid shape, and which lucide only draws as an outline.
 *
 * `circle.fill` is the status dot: a project's colour, a task's state, an org member's role. The
 * app draws it at 9 to 13 points, and at that size lucide's stroked `Circle` is a ring with
 * almost no ink in it — the colour that IS the signal barely reaches the screen. lucide sets
 * `fill="none"` on its root svg and forwards unknown props to it, so handing it a fill turns the
 * outline solid.
 *
 * Deliberately a short list rather than a rule about names ending in `.fill`: most of those have
 * a real lucide counterpart already, and filling something like `person.2.fill` would produce a
 * silhouette nobody asked for.
 */
const SOLID = new Set(['circle.fill', 'smallcircle.circle']);

export function SfIcon({
  name,
  size = 19,
  color,
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  return React.createElement(iconFor(name), {
    size,
    color,
    ...(SOLID.has(name) ? { fill: color } : null),
  });
}
