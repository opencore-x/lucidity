import { View } from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { ATTENTION_YELLOW } from '@/lib/theme';
import { useColorScheme } from '@/hooks/useColorScheme';
import {
  workspaceMenuGroups,
  type WorkspaceMenuProps,
} from '@/lib/worktree-menu';

export function WorkspaceMenu(props: WorkspaceMenuProps) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const groups = workspaceMenuGroups(props);
  const items = groups.flatMap((group) => group.items);
  const attention = items.some((item) => item.attention && !item.selected);
  const actions: MenuAction[] = groups.map((group) => ({
    id: group.title,
    title: group.title,
    displayInline: true,
    subactions: [
      {
        id: `heading:${group.title}`,
        title: group.title,
        attributes: { disabled: true },
      },
      ...group.items.map((item) => ({
        id: item.id,
        title: item.title,
        state: item.selected ? ('on' as const) : ('off' as const),
        ...(item.destructive ? { attributes: { destructive: true } } : {}),
      })),
    ],
  }));
  return (
    <MenuView
      actions={actions}
      onPressAction={({ nativeEvent }) =>
        items.find((item) => item.id === nativeEvent.event)?.action()
      }
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel="Switch worktree or repository"
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: SURFACES[scheme].cardRaised,
        }}
      >
        <SfIcon
          name="square.stack"
          size={24}
          color={attention ? ATTENTION_YELLOW : ANDROID_ACCENT[scheme]}
        />
      </View>
    </MenuView>
  );
}
