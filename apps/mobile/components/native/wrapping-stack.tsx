import * as React from 'react';
import { I18nManager, useWindowDimensions } from 'react-native';
import { HStack, ZStack } from '@expo/ui/swift-ui';
import { fixedSize, frame, offset, onGeometryChange, opacity } from '@/lib/ui/modifiers';
import { wrapLayout, type ItemSize } from '@/lib/wrap-layout';

/**
 * Expo UI has no flow layout. Measure the native items at their ideal widths and
 * position whole items on successive lines. Keeping them in one ZStack preserves
 * their identity when the width or contents change.
 */
export function WrappingStack({
  children,
  spacing = 8,
  lineSpacing = 6,
  minHeight = 0,
}: {
  children: React.ReactNode;
  spacing?: number;
  lineSpacing?: number;
  minHeight?: number;
}) {
  const [width, setWidth] = React.useState(0);
  const { fontScale } = useWindowDimensions();
  const measurementInputs = React.useMemo(
    () => ({ children, width, fontScale }),
    [children, width, fontScale]
  );
  const [sizes, setSizes] = React.useState<
    Record<string, ItemSize & { inputs: typeof measurementInputs }>
  >({});
  const items = React.Children.toArray(children).filter(React.isValidElement);
  const keys = items.map((item) => String(item.key));
  const ready = width > 0 && keys.every((key) => sizes[key] !== undefined);
  const layout = wrapLayout(
    keys.map((key) => sizes[key] ?? { width: 0, height: 0 }),
    width,
    spacing,
    lineSpacing
  );

  const measureItem = React.useCallback(
    (key: string, size: ItemSize) => {
      setSizes((previous) => {
        const item = previous[key];
        if (
          item?.inputs === measurementInputs &&
          item.width === size.width &&
          item.height === size.height
        )
          return previous;
        return { ...previous, [key]: { ...size, inputs: measurementInputs } };
      });
    },
    [measurementInputs]
  );
  const measureWidth = React.useCallback(({ width }: ItemSize) => setWidth(width), []);

  return (
    <ZStack
      alignment="topLeading"
      modifiers={[
        frame({
          minWidth: 0,
          maxWidth: Infinity,
          alignment: 'topLeading',
        }),
        frame({
          height: Math.max(minHeight, ready ? layout.height : 0),
          alignment: 'topLeading',
        }),
        onGeometryChange(measureWidth),
      ]}>
      {items.map((item, index) => (
        <HStack
          key={keys[index]}
          modifiers={[
            // Cap an unusually long item at the entire row width, never the leftover
            // space on a line. Single-line labels can then truncate inside their pill.
            ...(width > 0 ? [frame({ maxWidth: width })] : []),
            fixedSize({ horizontal: true, vertical: true }),
            // Remove per-chip observers after measuring: their global frames would
            // otherwise send events on every scroll. Remeasure for content/width/text-size changes.
            ...(sizes[keys[index]!]?.inputs !== measurementInputs
              ? [
                  onGeometryChange(({ width, height }) =>
                    measureItem(keys[index]!, { width, height })
                  ),
                ]
              : []),
            offset({
              x: layout.positions[index]!.x * (I18nManager.isRTL ? -1 : 1),
              y: layout.positions[index]!.y,
            }),
            opacity(ready ? 1 : 0),
          ]}>
          {item}
        </HStack>
      ))}
    </ZStack>
  );
}
