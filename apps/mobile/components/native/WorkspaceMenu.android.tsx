import { View } from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { ATTENTION_YELLOW } from '@/lib/theme';
import { useColorScheme } from '@/hooks/useColorScheme';
import {
  workspaceMenuGroups,
  type WorkspaceMenuItem,
  type WorkspaceMenuProps,
} from '@/lib/worktree-menu';

function menuAction(item: WorkspaceMenuItem): MenuAction {
  return { id: item.id, title: item.title, state: item.selected ? 'on' : 'off',
    subactions: item.children?.map(menuAction) };
}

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
      ...group.items.map(menuAction),
    ],
  }));
  return (
    <MenuView
      actions={actions}
      onPressAction={({ nativeEvent }) =>
        items.flatMap(item => item.children ?? [item]).find(item => item.id === nativeEvent.event)?.action()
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

export { WorkspaceMenu as StandaloneWorkspaceMenu };
