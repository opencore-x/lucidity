import { useState, type ComponentProps } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { RNHostView, VStack } from '@expo/ui/swift-ui';
import { frame, onGeometryChange } from '@/lib/ui/modifiers';
import { FocusedCommentThread } from './FocusedCommentThread';

/** Bound the RN scroll view to the sheet's viewport, including when cached rows
 * exist at mount. Otherwise RNHostView can measure the entire thread as its height. */
export function FocusedCommentView(
  props: ComponentProps<typeof FocusedCommentThread>,
) {
  // Reset anchor/read state for a new destination and remeasure embedded text
  // when Dynamic Type changes; the native host otherwise retains old row sizes.
  const { fontScale } = useWindowDimensions();
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <VStack
      modifiers={[
        frame({ maxWidth: Infinity, maxHeight: Infinity }),
        onGeometryChange(({ width, height }) =>
          setSize((old) =>
            old.width === width && old.height === height
              ? old
              : { width, height },
          ),
        ),
      ]}
    >
      {size.width > 0 && size.height > 0 ? (
        <RNHostView key={`${props.taskId}:${props.commentId}:${fontScale}`}>
          <View style={size}>
            <FocusedCommentThread {...props} />
          </View>
        </RNHostView>
      ) : null}
    </VStack>
  );
}
