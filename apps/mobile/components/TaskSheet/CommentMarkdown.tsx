import Markdown from 'react-native-markdown-display';
import { useRouter } from 'expo-router';
import type { Comment } from '@lucidity/shared';
import { commentMarkup } from '@/lib/commentLinks';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';
import { useSheetStore } from '@/stores/sheetStore';

/** Handle links stay inside the current app, including development builds. */
export function CommentMarkdown({
  comment,
  scheme,
}: {
  comment: Comment;
  scheme: 'light' | 'dark';
}) {
  const router = useRouter();
  const colors = COLORS[scheme];
  return (
    <Markdown
      style={{
        body: {
          color: colors.foreground,
          fontFamily: FONTS.regular,
          fontSize: 16,
        },
        strong: { fontFamily: FONTS.bold },
        link: { color: scheme === 'dark' ? '#64ADFF' : '#005EBF' },
        code_inline: { color: colors.foreground, backgroundColor: colors.card },
        fence: { color: colors.foreground, backgroundColor: colors.card },
      }}
      onLinkPress={(url) => {
        if (!url.startsWith('lucidity://profile/')) return true;
        useSheetStore.getState().closeSheet();
        router.push(`/profile/${url.slice('lucidity://profile/'.length)}`);
        return false;
      }}
    >
      {commentMarkup(comment)}
    </Markdown>
  );
}
