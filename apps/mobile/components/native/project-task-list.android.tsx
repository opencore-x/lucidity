import { useRNBarReserve } from '@/components/tabbar/chrome';
import { useState } from 'react';
// Known exception: this menu has no Android version yet and draws through `shims/swift-ui`.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import { Button, Menu } from '@expo/ui/swift-ui';
import { frame } from '@/lib/ui/modifiers';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import type { ProjectTaskListProps } from './project-task-list.types';

/** Long projects must not mount every swipe/menu/query subtree in a ScrollView. */
export function ProjectTaskList({
  header,
  tasks,
  renderTask,
  emptyContent,
  footer,
  onRefresh,
  onMove,
}: ProjectTaskListProps) {
  const { colorScheme } = useColorScheme();
  const colors = SURFACES[colorScheme];
  const insets = useSafeAreaInsets();
  const barReserve = useRNBarReserve();
  const [refreshing, setRefreshing] = useState(false);
  const bottomCorners = { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 };
  const topCorners = { borderTopLeftRadius: 16, borderTopRightRadius: 16 };
  const surface = { backgroundColor: colors.card };
  return (
    <FlatList
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: 30,
        paddingBottom: Math.max(24, insets.bottom, barReserve),
      }}
      data={tasks}
      keyExtractor={(task) => task.id}
      initialNumToRender={8}
      maxToRenderPerBatch={6}
      windowSize={5}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        // Query hooks retain and display refresh failures themselves.
        void onRefresh()
          .catch(() => {})
          .finally(() => setRefreshing(false));
      }}
      ListHeaderComponent={<View style={{ paddingBottom: 16 }}>{header}</View>}
      renderItem={({ item, index }) => (
        <View
          style={[
            surface,
            index === 0 && topCorners,
            index === tasks.length - 1 && !footer && bottomCorners,
          ]}>
          {index > 0 ? (
            <View
              style={{
                marginLeft: 16,
                height: StyleSheet.hairlineWidth,
                backgroundColor: colors.separator,
              }}
            />
          ) : null}
          <View style={[styles.row, { flexDirection: 'row', alignItems: 'center' }]}>
            <View style={{ flex: 1 }}>{renderTask(item)}</View>
            {onMove && tasks.length > 1 ? (
              <Menu
                label={
                  <Text
                    accessibilityLabel={`Reorder ${item.title}`}
                    style={{ color: colors.foreground, fontSize: 22, textAlign: 'center' }}>
                    ↕
                  </Text>
                }
                modifiers={[frame({ minHeight: 48, minWidth: 48, alignment: 'center' })]}>
                {index > 0 ? (
                  <Button label="Move up" onPress={() => onMove([index], index - 1)} />
                ) : null}
                {index < tasks.length - 1 ? (
                  <Button label="Move down" onPress={() => onMove([index], index + 2)} />
                ) : null}
              </Menu>
            ) : null}
          </View>
        </View>
      )}
      ListEmptyComponent={
        <View style={[surface, styles.row, topCorners, !footer && bottomCorners]}>
          {emptyContent}
        </View>
      }
      ListFooterComponent={
        footer ? <View style={[surface, styles.row, bottomCorners]}>{footer}</View> : null
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
});
