import React from 'react';
import { registerRootComponent } from 'expo';
import { Button, ScrollView, StatusBar, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LucidTabBar } from '../../components/tabbar/LucidTabBar';
import { useFixture, useNavPrefsStore } from './mocks';

const routes = ['(dashboard)', '(search)', '(code)', '(chat)', '(team)', '(projects)'].map(
  (name) => ({ key: name, name })
);
function Screen() {
  const insets = useSafeAreaInsets();
  const route = useFixture((state) => state.route);
  const last = useFixture((state) => state.last);
  return (
    <View style={{ flex: 1, backgroundColor: '#0a0a0a' }}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={{
          padding: 24,
          paddingTop: insets.top + 24,
          paddingBottom: 110,
        }}>
        <Text style={{ color: '#eee', fontSize: 26, fontWeight: '600' }}>Lucidity</Text>
        <Text testID="destination" style={{ color: '#aaa', fontSize: 16, marginVertical: 24 }}>
          Destination: {last}
        </Text>
        <Button
          title="Long menu"
          onPress={() => useNavPrefsStore.setState({ barSlots: ['dash', 'code'] })}
        />
        <Button
          title="Default menu"
          onPress={() =>
            useNavPrefsStore.setState({
              barSlots: ['dash', 'search', 'code', 'chat', 'notes'],
            })
          }
        />
        <Text style={{ color: '#ddd', fontSize: 17, lineHeight: 26, marginTop: 24 }}>
          Your work stays in view while destinations open above the navigation bar.
        </Text>
      </ScrollView>
      <LucidTabBar
        state={
          {
            key: 'fixture',
            index: routes.findIndex((r) => r.name === route),
            routes,
          } as any
        }
        navigation={
          {
            emit: () => ({ defaultPrevented: false }),
            navigate: (name: string) =>
              useFixture.setState({
                route: name,
                pathname: name === '(projects)' ? '/projects' : '/',
                last: name,
              }),
            dispatch: () => {},
          } as any
        }
        insets={insets}
        showLucid
        onLucidPress={() => useFixture.setState({ last: 'Lucid' })}
      />
    </View>
  );
}
function Preview() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Screen />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
registerRootComponent(Preview);
