import * as React from 'react';
import { Button, Text, View } from 'react-native';
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { createBottomTabNavigator } from 'expo-router/build/react-navigation/bottom-tabs';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { LucidTabBar } from '../../components/tabbar/LucidTabBar';
import {
  RealBottomInsetProvider,
  useChromeMode,
} from '../../components/tabbar/chrome';
import ConversationRoute from '../../app/(tabs)/(chat)/chat/[id]';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { useColorScheme } from '../../hooks/useColorScheme';
import { COLORS } from '../../lib/theme';

const Tabs = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function Conversations({ navigation }: any) {
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <Button
        title="Preview menu"
        onPress={() => navigation.getParent()?.getParent()?.goBack()}
      />
      <Button
        title="Open Alice conversation"
        onPress={() => navigation.navigate('conversation', { id: 'thread' })}
      />
    </View>
  );
}

function Messages() {
  return (
    <Stack.Navigator
      initialRouteName="chat"
      screenOptions={LARGE_TITLE_SCREEN_OPTIONS}
    >
      <Stack.Screen
        name="chat"
        component={Conversations}
        options={{ title: 'Messages' }}
      />
      <Stack.Screen name="conversation" component={ConversationRoute} />
    </Stack.Navigator>
  );
}

function Destination({ route }: any) {
  const { colorScheme } = useColorScheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ color: COLORS[colorScheme].foreground }}>
        {route.name} destination
      </Text>
    </View>
  );
}

export function ConversationTabs() {
  const insets = useSafeAreaInsets();
  const mode = useChromeMode();
  return (
    <RealBottomInsetProvider value={insets.bottom}>
      <SafeAreaInsetsContext.Provider value={{ ...insets, bottom: 0 }}>
        <Tabs.Navigator
          initialRouteName="(chat)"
          screenOptions={{ headerShown: false }}
          tabBar={({ state, navigation }) => (
            <LucidTabBar
              state={state}
              navigation={navigation}
              insets={insets}
              showLucid
              onLucidPress={() => {}}
              showAllDestinations={mode === 'expanded-bar'}
            />
          )}
        >
          <Tabs.Screen name="(dashboard)" component={Destination} />
          <Tabs.Screen name="(chat)" component={Messages} />
          <Tabs.Screen name="(search)" component={Destination} />
          <Tabs.Screen name="(code)" component={Destination} />
          <Tabs.Screen name="(projects)" component={Destination} />
        </Tabs.Navigator>
      </SafeAreaInsetsContext.Provider>
    </RealBottomInsetProvider>
  );
}
