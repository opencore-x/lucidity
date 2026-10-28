import PrivateReplyScreen from '../../components/lucid-reply/screen';
import { privateReplyScenario } from './api';
import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { View, ScrollView, Button, Text, Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import ThreadScreen from '../../components/chat/thread-screen';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { GlobalTaskSheet } from '../../components/TaskSheet/GlobalTaskSheet';
import { useComputerStore } from '../../stores/computerStore';
import { useReminderLifecycle } from '../../hooks/useReminderLifecycle';
import { retainResponse } from './notification-response';
import { me } from './api';
import { useSheetStore } from '../../stores/sheetStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { FONT_ASSETS } from '../../lib/fonts';
import { navigationRef } from '../mentions-preview/mocks';
import FollowupScreen from '../../components/followups/screen';
import FollowupsScreen from '../../components/followups/list';
import RepositoryRoutingScreen from '../../components/repository-routing/screen';
import {
  scenario,
  activityScenario,
  tasks,
  sourceId,
  collide,
  routingScenario,
  followupScenario,
  failNextFollowupSave,
} from './api';
import type { LucidInvocation } from '@lucidity/shared';
const Stack = createNativeStackNavigator();
const fonts =
  Platform.OS === 'android'
    ? Object.fromEntries(
        [
          '400Regular',
          '500Medium',
          '600SemiBold',
          '700Bold',
          '800ExtraBold',
        ].map((weight) => [
          `DMSans_${weight}`,
          `http://10.0.2.2:4231/__preview/font/${weight}`,
        ]),
      )
    : FONT_ASSETS;
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function Menu() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const open = (
    kind: 'comment' | 'message',
    status: LucidInvocation['status'],
    other = false,
    older = false,
  ) => {
    client.clear();
    scenario(status, kind, other, older);
    if (kind === 'comment')
      useSheetStore.getState().openSheet(tasks[0], undefined, sourceId);
    else navigationRef.navigate('chat', { id: 'thread' });
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 10 }}>
      <Button
        title="Appearance"
        onPress={() =>
          setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')
        }
      />
      {(['message', 'comment'] as const).map(kind => <Button key={kind} title={`Private ${kind} reply`} onPress={() => {
        client.clear(); privateReplyScenario(kind, true);
        if (kind === 'message') navigationRef.navigate('chat', { id: 'thread' });
        else { useSheetStore.getState().openSheet(tasks[0], undefined, sourceId); }
      }} />)}
      {(['queued', 'completed'] as const).map(status => <Button key={status} title={`Activity ${status}`} onPress={() => {
        client.clear(); activityScenario(status); useSheetStore.getState().openSheet(tasks[0]);
      }} />)}
      <Button
        title="Private reminder request"
        onPress={() => {
          client.clear();
          navigationRef.navigate('chat', { id: followupScenario() });
        }}
      />
      <Button
        title="Reminder save failure"
        onPress={() => {
          client.clear();
          const id = followupScenario();
          failNextFollowupSave();
          navigationRef.navigate('chat', { id });
        }}
      />
      <Button
        title="Unavailable reminder"
        onPress={() => {
          client.clear();
          followupScenario(true);
          navigationRef.navigate('followup', {
            id: '01900000-0000-7000-8000-000000000700',
          });
        }}
      />
      <Button
        title="Repository request"
        onPress={() => {
          client.clear();
          routingScenario();
          useComputerStore.setState({
            account: me.id,
            presence: {
              type: 'presence',
              daemonConnected: true,
              runtime: null,
              computer: {
                id: '01900000-0000-7000-8000-000000000800',
                name: 'Fixture computer',
              } as never,
            },
          });
          navigationRef.navigate('chat', { id: 'thread' });
        }}
      />
      {['Saved reminder tap', 'Unavailable reminder tap', 'Other account reminder tap'].map((title) => (
        <Button key={title} title={title} onPress={() => {
          client.clear();
          followupScenario(title === 'Unavailable reminder tap');
          retainResponse(title === 'Other account reminder tap' ? 'another-account' : me.id, '01900000-0000-7000-8000-000000000700');
          navigationRef.navigate('notification');
        }} />
      ))}
      {(
        ['queued', 'running', 'completed', 'failed', 'invalidated'] as const
      ).map((status) => (
        <View key={status}>
          <Button
            title={`Comment ${status}`}
            onPress={() => open('comment', status)}
          />
          <Button
            title={`Chat ${status}`}
            onPress={() => open('message', status)}
          />
        </View>
      ))}
      <Button
        title="Other person's request"
        onPress={() => open('message', 'running', true)}
      />
      <Button
        title="Older request link"
        onPress={() => open('message', 'completed', false, true)}
      />
      <Button
        title="Handle collision"
        onPress={() => {
          open('comment', 'queued');
          collide();
        }}
      />
    </ScrollView>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded, fontError] = useFonts(fonts);
  React.useEffect(() => {
    if (loaded || fontError) void SplashScreen.hideAsync();
  }, [loaded, fontError]);
  if (!loaded)
    return (
      <View style={{ padding: 40, backgroundColor: 'white', flex: 1 }}>
        <Text style={{ color: 'black' }}>
          {fontError
            ? `Preview fonts failed: ${fontError.message}`
            : 'Loading preview fonts...'}
        </Text>
      </View>
    );
  return (
    <SafeAreaProvider onLayout={() => { void SplashScreen.hideAsync(); }}>
      <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
        <Stack.Navigator>
          <Stack.Screen
            name="menu"
            component={Menu}
            options={{ title: 'Lucid preview' }}
          />
          <Stack.Screen name="chat" component={ThreadScreen} options={LARGE_TITLE_SCREEN_OPTIONS} />
          <Stack.Screen name="privateReply" component={PrivateReplyScreen} />
          <Stack.Screen name="followup" component={FollowupScreen} />
          <Stack.Screen name="followups" component={FollowupsScreen} />
          <Stack.Screen name="notification" component={NotificationResponseScreen} />
          <Stack.Screen name="repository" component={RepositoryRoutingScreen} />
          <Stack.Screen
            name="destination"
            component={() => <Text>Saved Code worktree</Text>}
          />
        </Stack.Navigator>
        <GlobalTaskSheet />
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
function NotificationResponseScreen() {
  useReminderLifecycle();
  return <Text>Opening saved reminder response…</Text>;
}
registerRootComponent(() => (
  <QueryClientProvider client={client}>
    <Preview />
  </QueryClientProvider>
));
