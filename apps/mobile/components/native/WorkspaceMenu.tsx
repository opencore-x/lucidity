import { Image, Menu, Section, Button, ScrollView } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  frame,
  scrollDisabled,
} from '@expo/ui/swift-ui/modifiers';
import {
  workspaceMenuGroups,
  type WorkspaceMenuProps,
} from '@/lib/worktree-menu';
import {
  fabGlass,
  FAB_DIAMETER,
  FAB_ICON_SIZE,
  ACCENT,
  YELLOW,
} from './lucidChat';

export function WorkspaceMenu(props: WorkspaceMenuProps) {
  const groups = workspaceMenuGroups(props);
  const attention = groups.some((group) =>
    group.items.some((item) => item.attention && !item.selected),
  );
  return (
    // iOS keeps menus in scroll content in fixed order. Expo UI has no menuOrder modifier yet.
    <ScrollView
      showsIndicators={false}
      modifiers={[
        scrollDisabled(),
        frame({ width: FAB_DIAMETER, height: FAB_DIAMETER }),
      ]}
    >
      <Menu
        label={
          <Image
            systemName="square.stack"
            size={FAB_ICON_SIZE}
            color={attention ? YELLOW : ACCENT}
            modifiers={[
              ...fabGlass(FAB_DIAMETER, props.scrim),
              accessibilityLabel('Switch worktree or repository'),
            ]}
          />
        }
      >
        {groups.map((group) => (
          <Section key={group.title} title={group.title}>
            {group.items.map((item) => (
              <Button
                key={item.id}
                label={item.title}
                role={item.destructive ? 'destructive' : undefined}
                systemImage={
                  item.destructive
                    ? 'trash'
                    : item.selected
                      ? 'circle.fill'
                      : item.attention
                        ? 'exclamationmark.circle.fill'
                        : item.id === 'new-worktree'
                          ? 'plus'
                          : item.id === 'choose-repo'
                            ? 'folder'
                            : 'circle'
                }
                onPress={item.action}
              />
            ))}
          </Section>
        ))}
      </Menu>
    </ScrollView>
  );
}
