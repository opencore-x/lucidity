import * as React from 'react';
import { registerRootComponent } from 'expo';
import { Button, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useColorScheme } from '../../hooks/useColorScheme';
import StandupsScreen from '../../app/standups/[orgId]';
import { GlobalRequestSheet } from '../../components/RequestSheet/GlobalRequestSheet.android';
import { useRequestSheetStore } from '../../stores/requestSheetStore';
import { usePreview } from './services';
import TabBarScreen from '../../app/tab-bar';
import { ProjectTaskList } from '../../components/native/project-task-list.android';
import { SwipeActions, Text as UIText, Button as UIAction } from '@expo/ui/swift-ui';
const client = new QueryClient();
function Preview() {
  const [screen, setScreen] = React.useState('menu');
  const [tasks, setTasks] = React.useState([
    { id: 'a', title: 'First task' },
    { id: 'b', title: 'Second task' },
    { id: 'c', title: 'Third task' },
  ]);
  const { colorScheme, setColorScheme } = useColorScheme();
  const state = usePreview();
  const color = colorScheme === 'dark' ? '#fff' : '#111';
  return (
    <View
      style={{
        flex: 1,
        paddingTop: 48,
        backgroundColor: colorScheme === 'dark' ? '#121212' : '#fafafa',
      }}>
      {screen !== 'menu' ? (
        <>
          <Button title="Back to preview" onPress={() => setScreen('menu')} />
          {screen === 'standups' ? (
            <StandupsScreen />
          ) : screen === 'tabs' ? (
            <TabBarScreen />
          ) : (
            <ProjectTaskList
              tasks={tasks as any}
              header={<Text style={{ color }}>Task ordering</Text>}
              emptyContent={null}
              onRefresh={async () => {}}
              renderTask={(task) => <Text style={{ color, fontSize: 17 }}>{task.title}</Text>}
              onMove={(from, to) =>
                setTasks((current) => {
                  const next = [...current];
                  const [moved] = next.splice(from[0], 1);
                  next.splice(from[0] < to ? to - 1 : to, 0, moved);
                  return next;
                })
              }
            />
          )}
        </>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
          <Text style={{ color, fontSize: 24 }}>Android release preview</Text>
          <Text style={{ color }}>
            Synthetic services. No live accounts or writes. First save fails.
          </Text>
          <SwipeActions>
            <UIText>Sample project</UIText>
            <SwipeActions.Actions>
              <UIAction
                label="Edit sample project"
                onPress={() =>
                  usePreview.setState((value) => ({
                    writes: [...value.writes, { action: 'edit-project' }],
                  }))
                }
              />
              <UIAction
                label="Delete sample project"
                role="destructive"
                onPress={() =>
                  usePreview.setState((value) => ({
                    writes: [...value.writes, { action: 'delete-project' }],
                  }))
                }
              />
            </SwipeActions.Actions>
          </SwipeActions>
          <Button title="Tab ordering" onPress={() => setScreen('tabs')} />
          <Button title="Task ordering" onPress={() => setScreen('tasks')} />
          <Button title="Standups" onPress={() => setScreen('standups')} />
          <Button
            title="New request"
            onPress={() => useRequestSheetStore.getState().openNew('preview-org')}
          />
          <Button
            title="Prefilled request"
            onPress={() =>
              useRequestSheetStore.getState().openNew('preview-org', {
                title: 'LED bulbs',
                quantity: 4,
                forProjectId: 'project-12',
                notes: 'Warehouse lighting',
              })
            }
          />
          <Button title="Fail next save" onPress={state.failure} />
          <Button
            title="Toggle appearance"
            onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
          />
          <Text selectable style={{ color }} accessibilityLabel="Saved fixture values">
            {JSON.stringify(state.writes, null, 2)}
          </Text>
        </ScrollView>
      )}
      <GlobalRequestSheet />
    </View>
  );
}
registerRootComponent(() => (
  <QueryClientProvider client={client}>
    <SafeAreaProvider>
      <Preview />
    </SafeAreaProvider>
  </QueryClientProvider>
));
