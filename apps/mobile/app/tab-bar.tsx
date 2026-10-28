import * as React from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import {
  Button,
  Host,
  HStack,
  Image,
  List,
  Menu,
  RNHostView,
  Section,
  Spacer,
  Text,
} from '@expo/ui/swift-ui';
import {
  buttonStyle,
  contentShape,
  deleteDisabled,
  disabled,
  foregroundStyle,
  frame,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  listSectionMargins,
  listStyle,
  padding,
  shapes,
} from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useTabSlots, type TabDestination } from '@/hooks/useTabSlots';
import { MAX_BAR_SLOTS, MIN_BAR_SLOTS, useNavPrefsStore } from '@/stores/navPrefsStore';
import { TabBarPreview } from '@/components/tabbar/TabBarPreview';

const MUTED_GRAY = '#8E8E93';
const ADD_GREEN = '#34C759';
/** SwiftUI reads a fully-transparent colour as `Color.clear`, so the row draws no grouped card. */
const CLEAR = '#00000000';

/**
 * The tab bar editor.
 *
 * Three things in one screen, in the order you'd want them: what the bar looks like right now, what
 * is on it (drag to reorder, swipe to take one off), and what is in the menu behind the chevron
 * (tap to promote). Everything not on the bar is in the menu and vice versa, so the two lists are
 * always the whole catalog and nothing can be lost between them.
 *
 * `Host` is the screen's ROOT with nothing between it and the `List`. That is load-bearing:
 * react-native-screens finds the scroll view for the native large title by walking `subviews[0]`
 * from the screen's root, so a single RN `<View>` wrapper here would freeze the title (see the
 * gotcha in CLAUDE.md). The preview is React Native, but it goes INSIDE the list through
 * `RNHostView` rather than above it, which keeps the walk intact.
 */
export default function TabBarScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';

  const { destinations, overflow } = useTabSlots();
  const setBarSlots = useNavPrefsStore((s) => s.setBarSlots);
  const addSlot = useNavPrefsStore((s) => s.addSlot);
  const removeSlot = useNavPrefsStore((s) => s.removeSlot);

  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the grouped list into a readable column on a wide iPad; no-op on a phone (#303).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;
  // The list's own inset (16 a side) plus whatever the iPad gutter takes, so the preview card knows
  // the width it actually gets rather than assuming the full screen.
  const previewWidth = Math.max(
    0,
    windowWidth - gutter * 2 - LIST_H_INSET * 2 - PREVIEW_PADDING * 2,
  );

  const atMin = destinations.length <= MIN_BAR_SLOTS;
  const barFull = destinations.length >= MAX_BAR_SLOTS;

  // SwiftUI's move semantics: `destination` is an index in the list as it stood BEFORE the row was
  // lifted out, so dragging downward overshoots by one once the source is removed. Same arithmetic
  // as the task reorder in `app/project/[id].tsx` — keep the two in step if either changes.
  const onMove = React.useCallback(
    (from: number[], to: number) => {
      const next = destinations.map((d) => d.key);
      const src = from[0];
      if (src === undefined) return;
      const [moved] = next.splice(src, 1);
      next.splice(src < to ? to - 1 : to, 0, moved);
      setBarSlots(next);
    },
    [destinations, setBarSlots],
  );

  const onDelete = React.useCallback(
    (indices: number[]) => {
      for (const i of indices) {
        const d = destinations[i];
        if (d && !d.pinned) removeSlot(d.key);
      }
    },
    [destinations, removeSlot],
  );

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List modifiers={[listStyle('insetGrouped'), padding({ horizontal: gutter })]}>
        <Section
          modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}
          footer={
            <Text>
              The chevron takes a slot of its own, and opens everything that isn&apos;t on the bar.
            </Text>
          }>
          {/* The preview sits on the screen itself, with no grouped-cell card behind it — a fully
              transparent row background reads to SwiftUI as `Color.clear`, and zeroed insets stop
              the row reserving margins around it. The bar's glass is the only thing meant to be
              visible here, so anything drawn behind it just reads as a box around a box.
              `matchContents` sizes the row from the preview rather than stretching the preview to
              a height SwiftUI picked. */}
          <HStack
            modifiers={[
              listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
              listRowBackground(CLEAR),
              listRowSeparator('hidden'),
            ]}>
            <RNHostView matchContents>
              <TabBarPreview destinations={destinations} width={previewWidth} />
            </RNHostView>
          </HStack>
        </Section>

        <Section
          title="On the bar"
          footer={
            <Text>
              {Platform.OS === 'android'
                ? `Use each row's menu to reorder or move it off the bar. Keep at least ${MIN_BAR_SLOTS} and at most ${MAX_BAR_SLOTS}.`
                : atMin
                  ? `Drag to reorder. Two is the fewest the bar can hold — add another before taking one off.`
                  : `Drag to reorder, swipe left to move one into the menu. Up to ${MAX_BAR_SLOTS}.`}
            </Text>
          }>
          <List.ForEach onMove={onMove} onDelete={onDelete}>
            {destinations.map((d, index) => (
              <SlotRow
                key={d.key}
                destination={d}
                accent={accent}
                locked={d.pinned || atMin}
                actions={
                  Platform.OS === 'android' ? (
                    <Menu label="Actions" modifiers={[frame({ minHeight: 48 })]}>
                      {index > 0 ? (
                        <Button label="Move up" onPress={() => onMove([index], index - 1)} />
                      ) : null}
                      {index < destinations.length - 1 ? (
                        <Button label="Move down" onPress={() => onMove([index], index + 2)} />
                      ) : null}
                      {!d.pinned && !atMin ? (
                        <Button label="Move to menu" onPress={() => onDelete([index])} />
                      ) : null}
                    </Menu>
                  ) : undefined
                }
              />
            ))}
          </List.ForEach>
        </Section>

        {overflow.length > 0 ? (
          <Section
            title="In the menu"
            footer={
              <Text>
                {barFull
                  ? `The bar is full at ${MAX_BAR_SLOTS}. Take one off to move another up.`
                  : 'Tap to move one onto the bar. Everything here stays reachable behind the chevron.'}
              </Text>
            }>
            {overflow.map((d) => (
              <MenuRow
                key={d.key}
                destination={d}
                accent={accent}
                disabledReason={barFull}
                onAdd={() => addSlot(d.key)}
              />
            ))}
          </Section>
        ) : null}
      </List>
    </Host>
  );
}

/** The grouped list's own horizontal inset, either side. */
const LIST_H_INSET = 16;
/** Breathing room between the preview card and the row edge. */
const PREVIEW_PADDING = 4;

/**
 * A row for a destination that's on the bar.
 *
 * `deleteDisabled` rather than a guard in the handler: a swipe that reveals Delete and then quietly
 * refuses is worse than no swipe at all — it reads as the app having dropped the gesture. Locked
 * rows simply don't offer it. They stay draggable, though; being unable to leave the bar is no
 * reason to be stuck at position one.
 */
function SlotRow({
  destination,
  accent,
  locked,
  actions,
}: {
  destination: TabDestination;
  accent: string;
  locked?: boolean;
  actions?: React.ReactNode;
}) {
  return (
    <HStack spacing={12} modifiers={[deleteDisabled(locked === true)]}>
      <Image
        systemName={destination.sfSymbol}
        size={17}
        color={accent}
        modifiers={[frame({ width: 26, alignment: 'center' })]}
      />
      <Text>{destination.label}</Text>
      <Spacer />
      {/* The drag affordance. SwiftUI draws no handle outside edit mode, so without this the row
          gives no hint it can be moved — and a long-press-to-drag nobody knows about is a feature
          that doesn't exist. */}
      {actions ?? <Image systemName="line.3.horizontal" size={15} color={MUTED_GRAY} />}
    </HStack>
  );
}

/**
 * A row for a destination that's in the overflow menu.
 *
 * The whole row adds it, not just the leading glyph — `contentShape` is what makes that true, since
 * a plain-style Button hit-tests only where its label draws and the Spacer's gap would otherwise be
 * dead to touch.
 */
function MenuRow({
  destination,
  accent,
  disabledReason,
  onAdd,
}: {
  destination: TabDestination;
  accent: string;
  disabledReason: boolean;
  onAdd: () => void;
}) {
  return (
    <Button onPress={onAdd} modifiers={[buttonStyle('plain'), disabled(disabledReason)]}>
      {/* Same leading-icon-then-label shape as a row on the bar, so the two lists scan as one
          catalog split in two rather than as two different kinds of thing. Only the trailing
          affordance differs: a drag handle up there, the add action here. */}
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <Image
          systemName={destination.sfSymbol}
          size={17}
          color={disabledReason ? MUTED_GRAY : accent}
          modifiers={[frame({ width: 26, alignment: 'center' })]}
        />
        <Text modifiers={disabledReason ? [foregroundStyle(MUTED_GRAY)] : []}>
          {destination.label}
        </Text>
        <Spacer />
        <Image
          systemName="plus.circle.fill"
          size={17}
          color={disabledReason ? MUTED_GRAY : ADD_GREEN}
        />
      </HStack>
    </Button>
  );
}
