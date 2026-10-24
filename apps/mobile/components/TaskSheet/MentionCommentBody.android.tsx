import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Column, RNHostView } from '@expo/ui/jetpack-compose';
import {
  fillMaxWidth,
  onSizeChanged,
} from '@expo/ui/jetpack-compose/modifiers';
import type { Comment } from '@lucidity/shared';
import { CommentMarkdown } from './CommentMarkdown';

export function MentionCommentBody({
  comment,
  dark,
}: {
  comment: Comment;
  dark: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  return (
    <Column
      modifiers={[
        fillMaxWidth(),
        onSizeChanged((size) => setWidth(size.width)),
      ]}
    >
      {width > 0 ? (
        <RNHostView
          key={fontScale}
          matchContents
          style={{ position: 'absolute' }}
        >
          <View style={{ width }}>
            <CommentMarkdown
              comment={comment}
              scheme={dark ? 'dark' : 'light'}
            />
          </View>
        </RNHostView>
      ) : null}
    </Column>
  );
}
