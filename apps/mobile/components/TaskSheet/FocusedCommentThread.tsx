import { CommentActions } from './CommentActions';
import * as React from 'react';
import {
  ActivityIndicator,
  Image as RNImage,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { commentsApi } from '@/api/comments';
import { ApiError } from '@/api/client';
import { useComments } from '@/hooks/useComments';
import { useMarkCommentRead } from '@/hooks/useNotifications';
import { commentsWithAnchor } from '@/lib/commentLinks';
import { commentAgent, commentAuthorName, commentAttributionDetails, commentLucidRequester } from '@/lib/commentAttribution';
import { Sparkles } from 'lucide-react-native';
import { commentAgentAsset } from './commentAgentAssets';
import type { Comment } from '@lucidity/shared';
import { FONTS } from '@/lib/fonts';
import { COLORS } from '@/lib/theme';
import { CommentMarkdown } from './CommentMarkdown';
import { LucidMessageStatus } from '@/components/chat/LucidMessageStatus';
import { useMyUserId } from '@/hooks/useMe';
import { hasActiveLucid } from '@/lib/lucidInvocationView';
import { useSheetStore } from '@/stores/sheetStore';
import { RNMonogram } from '@/components/native/RNMonogram';
import { formatRelativeTime } from '@/utils/helpers';

/** A native scroll view inside the task sheet. A linked comment has its own query,
 * so the anchor remains reachable beyond the ordinary comments list's ceiling. */
export function FocusedCommentThread({
  taskId,
  commentId,
  scheme,
  onDetails,
  onReply,
}: {
  taskId: string;
  commentId: string;
  scheme: 'light' | 'dark';
  onDetails: () => void;
  onReply?: () => void;
}) {
  const colors = COLORS[scheme];
  const myUserId = useMyUserId();
  const { height: screenHeight } = useWindowDimensions();
  const comments = useComments(taskId);
  const anchor = useQuery({
    queryKey: ['comments', taskId, commentId],
    queryFn: () => commentsApi.get(taskId, commentId),
    retry: false,
    refetchInterval: (query) => hasActiveLucid(query.state.data ? [query.state.data] : []) ? 3000 : false,
  });
  const { mutate: markRead } = useMarkCommentRead();
  const scroll = React.useRef<ScrollView>(null);
  const targetY = React.useRef<number | null>(null);
  const contentHeight = React.useRef(0);
  const targetHeight = React.useRef(0);
  const viewportHeight = React.useRef(0);
  const touched = React.useRef(false);
  const marked = React.useRef(false);
  const offset = React.useRef(0);
  const pendingFrame = React.useRef<number | null>(null);
  const [located, setLocated] = React.useState(false);
  const missing =
    anchor.error instanceof ApiError &&
    [403, 404].includes(anchor.error.status);
  const rows = commentsWithAnchor(comments.data ?? [], anchor.data).filter(
    (comment) => !missing || comment.id !== commentId,
  );
  const ready = anchor.isSuccess && comments.fetchStatus !== 'fetching';

  const confirmVisible = React.useCallback(() => {
    if (
      !ready ||
      targetY.current === null ||
      !viewportHeight.current ||
      viewportHeight.current > screenHeight
    )
      return;
    const top = targetY.current - offset.current;
    if (
      top < -1 ||
      top + Math.min(targetHeight.current, 80) > viewportHeight.current
    )
      return;
    setLocated(true);
    if (!marked.current) {
      marked.current = true;
      markRead(commentId);
    }
  }, [ready, markRead, commentId, screenHeight]);
  const jump = React.useCallback(() => {
    if (
      !ready ||
      touched.current ||
      targetY.current === null ||
      !viewportHeight.current ||
      !contentHeight.current
    )
      return;
    // Scroll only after the native layout commit. A cached list mounts before its
    // UIScrollView has its final content size; scrolling during onLayout is clamped.
    if (pendingFrame.current !== null)
      cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = requestAnimationFrame(() => {
      pendingFrame.current = requestAnimationFrame(() => {
        pendingFrame.current = null;
        if (touched.current || targetY.current === null) return;
        scroll.current?.scrollTo({
          y: Math.max(0, targetY.current - 12),
          animated: false,
        });
        pendingFrame.current = requestAnimationFrame(() => {
          pendingFrame.current = null;
          confirmVisible();
        });
      });
    });
  }, [ready, confirmVisible]);
  React.useEffect(() => {
    jump();
  }, [jump]);
  React.useEffect(
    () => () => {
      if (pendingFrame.current !== null)
        cancelAnimationFrame(pendingFrame.current);
    },
    [],
  );

  const action = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 }}
    >
      <Text
        style={{
          color: colors.foreground,
          fontFamily: FONTS.semibold,
          fontSize: 16,
          fontWeight: '600',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {action('Task details', onDetails)}
        {onReply ? action('Reply', onReply) : null}
      </View>
      {anchor.isError ? (
        <View style={{ padding: 16 }}>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: FONTS.regular,
              fontSize: 16,
            }}
          >
            {missing
              ? 'This comment was deleted or is no longer available.'
              : 'Could not load the comment. Check your connection and try again.'}
          </Text>
          {!missing
            ? action('Retry', () => {
                void anchor.refetch();
                void comments.refetch();
              })
            : null}
        </View>
      ) : null}
      {comments.isError
        ? action('Could not load the rest of the discussion. Retry', () => {
            void comments.refetch();
          })
        : null}
      {!located && !anchor.isError ? (
        <ActivityIndicator accessibilityLabel="Loading comment" />
      ) : null}
      <ScrollView
        ref={scroll}
        style={{ flex: 1, opacity: located || anchor.isError ? 1 : 0 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 80 }}
        scrollEnabled={located || anchor.isError}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => {
          touched.current = true;
        }}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.y;
          confirmVisible();
        }}
        onLayout={(event) => {
          viewportHeight.current = event.nativeEvent.layout.height;
          jump();
        }}
        onContentSizeChange={(_width, height) => {
          contentHeight.current = height;
          jump();
        }}
      >
        {rows.map((comment) => (
          <View
            key={comment.id}
            testID={`comment-${comment.id}`}
            onLayout={
              comment.id === commentId
                ? (event) => {
                    targetY.current = event.nativeEvent.layout.y;
                    targetHeight.current = event.nativeEvent.layout.height;
                    jump();
                  }
                : undefined
            }
            style={{
              padding: 14,
              marginBottom: 12,
              borderRadius: 14,
              borderWidth: comment.id === commentId ? 2 : 1,
              borderColor: comment.id === commentId ? '#0A84FF' : colors.border,
              backgroundColor:
                comment.id === commentId
                  ? scheme === 'dark'
                    ? '#15283D'
                    : '#EDF5FF'
                  : colors.card,
            }}
          >
            {comment.replyToId ? action('View replied comment', () => useSheetStore.setState({ commentFocus: { taskId, commentId: comment.replyToId! } })) : null}
            {comment.id === commentId ? (
              <Text
                style={{
                  color: scheme === 'dark' ? '#64ADFF' : '#005EBF',
                  fontFamily: FONTS.regular,
                  fontSize: 13,
                  marginBottom: 8,
                }}
              >
                Linked comment
              </Text>
            ) : null}
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <CommentAuthorMark comment={comment} scheme={scheme} />
              <Text
                numberOfLines={1}
                style={{
                  flexShrink: 1,
                  color: colors.foreground,
                  fontFamily: FONTS.semibold,
                  fontSize: 16,
                  fontWeight: '600',
                }}
              >
                {commentLucidRequester(comment, myUserId) ? 'Lucid' : commentAuthorName(comment, 'Unknown author')}
              </Text>
              <Text numberOfLines={1} style={{ color: colors.mutedForeground, fontFamily: FONTS.regular, fontSize: 12 }}>
                {formatRelativeTime(comment.createdAt)}
              </Text>
              <View style={{ flex: 1 }} />
              <CommentActions taskId={taskId} commentId={comment.id} scheme={scheme} details={commentAttributionDetails(comment)} />
            </View>
            {commentLucidRequester(comment, myUserId) ? <Text
              style={{
                color: colors.mutedForeground,
                fontFamily: FONTS.regular,
                fontSize: 13,
                marginVertical: 8,
              }}
            >
              {commentLucidRequester(comment, myUserId)}
            </Text> : null}
            <CommentMarkdown comment={comment} scheme={scheme} />
            {comment.lucidInvocation ? <LucidMessageStatus mine={comment.lucidInvocation.invokerId === myUserId} run={comment.lucidInvocation} rowId={comment.id} scheme={scheme}
              author={comment.authorHandle ? `@${comment.authorHandle}` : comment.authorName || 'the author'}
              onOpen={(id) => useSheetStore.setState({ commentFocus: { taskId, commentId: id } })} /> : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function CommentAuthorMark({ comment, scheme }: { comment: Comment; scheme: 'light' | 'dark' }) {
  const agent = commentAgent(comment);
  if (!agent) return <RNMonogram name={comment.authorName} handle={comment.authorHandle} avatarUrl={comment.authorAvatarUrl} />;
  const asset = comment.lucidInvocation
    ? scheme === 'dark' ? require('@/assets/images/lucidity-mark-chalk.png') : require('@/assets/images/lucidity-mark-ink.png')
    : commentAgentAsset(agent.provider, scheme === 'dark');
  return asset
    ? <RNImage source={asset} accessibilityLabel={`${agent.name} AI comment`} style={{ width: comment.lucidInvocation ? 16 : 20, height: comment.lucidInvocation ? 16 : 20 }} />
    : <Sparkles size={20} color={COLORS[scheme].mutedForeground} accessibilityLabel="AI comment" />;
}
