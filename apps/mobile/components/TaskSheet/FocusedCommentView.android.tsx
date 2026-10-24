import { useState, type ComponentProps } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Column, RNHostView } from '@expo/ui/jetpack-compose';
import {
  fillMaxWidth,
  weight,
  onSizeChanged,
} from '@expo/ui/jetpack-compose/modifiers';
import { FocusedCommentThread } from './FocusedCommentThread';

export function FocusedCommentView(
  props: ComponentProps<typeof FocusedCommentThread>,
) {
  // Reset anchor/read state for a new destination and remeasure embedded text
  // when Dynamic Type changes; the native host otherwise retains old row sizes.
  const { fontScale } = useWindowDimensions();
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <Column
      modifiers={[
        fillMaxWidth(),
        weight(1),
        onSizeChanged(({ width, height }) =>
          setSize((old) =>
            old.width === width && old.height === height
              ? old
              : { width, height },
          ),
        ),
      ]}
    >
      {size.width > 0 && size.height > 0 ? (
        <RNHostView
          key={`${props.taskId}:${props.commentId}:${fontScale}`}
          modifiers={[fillMaxWidth(), weight(1)]}
        >
          <View style={size}>
            <FocusedCommentThread {...props} />
          </View>
        </RNHostView>
      ) : null}
    </Column>
  );
}
