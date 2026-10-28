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
import { SwipeActions, Text as UIText, Button as UIAction } from '@expo/ui/swift-ui';
const client = new QueryClient();
function Preview() {
  const [standups, setStandups] = React.useState(false);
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
      {standups ? (
        <>
          <Button title="Back to preview" onPress={() => setStandups(false)} />
          <StandupsScreen />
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
              <UIAction label="Edit sample project" onPress={() => usePreview.setState((value) => ({ writes: [...value.writes, { action: 'edit-project' }] }))} />
              <UIAction label="Delete sample project" role="destructive" onPress={() => usePreview.setState((value) => ({ writes: [...value.writes, { action: 'delete-project' }] }))} />
            </SwipeActions.Actions>
          </SwipeActions>
          <Button title="Standups" onPress={() => setStandups(true)} />
          <Button
            title="New request"
            onPress={() => useRequestSheetStore.getState().openNew('preview-org')}
          />
          <Button
            title="Prefilled request"
            onPress={() =>
              useRequestSheetStore
                .getState()
                .openNew('preview-org', {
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
