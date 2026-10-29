import { useRef } from 'react';
import { Pressable, View } from 'react-native';
import { MenuView, type MenuComponentRef } from '@expo/ui/community/menu';
import { Ellipsis } from 'lucide-react-native';
import { openContentReport } from '@/lib/reportContent';
import { shareTask } from '@/lib/shareTask';
import { COLORS } from '@/lib/theme';

/** The focused discussion is React Native on both platforms. */
export function CommentActions({ taskId, commentId, scheme, details }: {
  taskId: string;
  commentId: string;
  scheme: 'light' | 'dark';
  details: string[];
}) {
  const menu = useRef<MenuComponentRef>(null);
  const label = 'Comment actions';
  const glyph = <Ellipsis size={20} color={COLORS[scheme].mutedForeground} />;
  return <View style={{ width: 44, height: 44 }}>
    <MenuView ref={menu} style={{ position: 'absolute', inset: 0 }} actions={[
      ...details.map((title, index) => ({ id: `detail-${index}`, title, attributes: { disabled: true } })),
      { id: 'share', title: 'Share comment' },
      { id: 'report', title: 'Report comment' },
    ]} onPressAction={({ nativeEvent }) => {
      if (nativeEvent.event === 'share') void shareTask({ taskId, commentId });
      if (nativeEvent.event === 'report') openContentReport('comment', commentId);
    }}>
      <View style={{ width: 44, height: 44 }} />
    </MenuView>
    <Pressable onPress={() => menu.current?.show()} accessibilityRole="button" accessibilityLabel={label}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>{glyph}</Pressable>
  </View>;
}
