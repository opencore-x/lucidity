import { Host, Image, Menu, Section, Button, ScrollView } from '@expo/ui/swift-ui';
import { Platform } from 'react-native';
import {
  accessibilityLabel,
  frame,
  scrollDisabled,
} from '@expo/ui/swift-ui/modifiers';
import {
  workspaceMenuGroups,
  type WorkspaceMenuItem,
  type WorkspaceMenuProps,
} from '@/lib/worktree-menu';
import {
  fabGlass,
  FAB_DIAMETER,
  FAB_ICON_SIZE,
  ACCENT,
  YELLOW,
} from './lucidChat';

function WorkspaceAction({ item }: { item: WorkspaceMenuItem }) {
  if (item.children) return <Menu label={item.title} systemImage={item.attention ? 'exclamationmark.circle.fill' : 'folder'}>
    {item.children.map(child => <WorkspaceAction key={child.id} item={child} />)}
  </Menu>;
  const icon = item.selected ? 'circle.fill' : item.attention ? 'exclamationmark.circle.fill'
    : item.id === 'new-worktree' ? 'plus' : item.id === 'choose-repo' ? 'folder' : 'circle';
  return <Button label={item.title} systemImage={icon} onPress={item.action} />;
}

export function StandaloneWorkspaceMenu(props: WorkspaceMenuProps) {
  return <Host matchContents colorScheme="dark"><WorkspaceMenu {...props} /></Host>;
}

export function WorkspaceMenu(props: WorkspaceMenuProps) {
  const groups = workspaceMenuGroups(props, { nestCurrentRepo: Platform.OS === 'ios' && !Platform.isPad });
  const attention = groups.some((group) =>
    group.items.some((item) => item.attention && (!item.selected || !!item.children)),
  );
  return (
    // iOS keeps menus in scroll content in fixed order. Expo UI has no menuOrder modifier yet.
    <ScrollView
      showsIndicators={false}
      modifiers={[
        scrollDisabled(),
        ...fabGlass(FAB_DIAMETER),
      ]}
    >
      <Menu
        modifiers={[accessibilityLabel('Switch worktree or repository')]}
        label={
          <Image systemName="square.stack" size={FAB_ICON_SIZE} color={attention ? YELLOW : ACCENT}
            modifiers={[frame({ width: FAB_DIAMETER, height: FAB_DIAMETER })]} />
        }
      >
        {groups.map((group) => (
          <Section key={group.title} title={group.title}>
            {group.items.map(item => <WorkspaceAction key={item.id} item={item} />)}
          </Section>
        ))}
      </Menu>
    </ScrollView>
  );
}
