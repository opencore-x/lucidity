import { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { RNHostView, VStack } from '@expo/ui/swift-ui';
import { frame, onGeometryChange } from '@/lib/ui/modifiers';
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
    <VStack
      modifiers={[
        frame({ maxWidth: Infinity, minHeight: 1 }),
        onGeometryChange((size) => setWidth(size.width)),
      ]}
    >
      {width > 0 ? (
        <RNHostView key={fontScale} matchContents>
          <View style={{ width }}>
            <CommentMarkdown
              comment={comment}
              scheme={dark ? 'dark' : 'light'}
            />
          </View>
        </RNHostView>
      ) : null}
    </VStack>
  );
}
