import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { View, Text, Button } from 'react-native';
import { SafeAreaProvider, SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer, useNavigation } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { createBottomTabNavigator } from 'expo-router/build/react-navigation/bottom-tabs';
import { LucidTabBar } from '../../components/tabbar/LucidTabBar';
import { RealBottomInsetProvider } from '../../components/tabbar/chrome';
import ProjectScreen from '../../components/projects/project-screen';
import ProjectSettingsScreen from '../../app/project/[id]/settings';
import { GlobalProjectSheet } from '../../components/ProjectSheet/GlobalProjectSheet';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME, COLORS } from '../../lib/theme';
import { FONT_ASSETS } from '../../lib/fonts';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { navigationRef, useFixture } from './mocks';
const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const Projects = createNativeStackNavigator();
function Menu() {
  const navigation = useNavigation<any>();
  const { colorScheme, setColorScheme } = useColorScheme();
  return <View style={{ flex: 1, justifyContent: 'center' }}>
    <Button title="Appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
    <Button title="Open project" onPress={() => navigation.navigate('project', { id: 'preview' })} />
    <Button title="View only" onPress={() => { useFixture.setState((s: any) => ({ project: { ...s.project, userAccess: 'view' } })); navigation.navigate('project', { id: 'preview' }); }} />
    <Button title="Empty" onPress={() => { useFixture.setState({ tasks: [] }); navigation.navigate('project', { id: 'preview' }); }} />
    <Button title="Task error" onPress={() => { useFixture.setState({ failed: true }); navigation.navigate('project', { id: 'preview' }); }} />
  </View>;
}
function Destination({ route }: any) {
  const { colorScheme } = useColorScheme();
  return <View style={{ padding: 30, paddingTop: 180 }}><Text style={{ color: COLORS[colorScheme].foreground }}>{route.params.title}</Text></View>;
}
function ProjectsStack() {
  return <Projects.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
    <Projects.Screen name="menu" component={Menu} options={{ title: 'Project preview' }} />
    <Projects.Screen name="project" component={ProjectScreen} />
  </Projects.Navigator>;
}
function TabShell() {
  const insets = useSafeAreaInsets();
  return <RealBottomInsetProvider value={insets.bottom}>
    <SafeAreaInsetsContext.Provider value={{ ...insets, bottom: 0 }}>
      <Tabs.Navigator initialRouteName="(projects)" screenOptions={{ headerShown: false }} tabBar={props => <LucidTabBar {...props} insets={insets} showLucid onLucidPress={() => {}} />}>
        {['(projects)', '(dashboard)', '(search)', '(code)', '(chat)', '(team)'].map(name => <Tabs.Screen key={name} name={name} component={ProjectsStack} />)}
      </Tabs.Navigator>
    </SafeAreaInsetsContext.Provider>
  </RealBottomInsetProvider>;
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded] = useFonts(FONT_ASSETS);
  React.useEffect(() => { if (loaded) void SplashScreen.hideAsync(); }, [loaded]);
  if (!loaded) return null;
  return <GestureHandlerRootView><SafeAreaProvider><NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
    <Stack.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
      <Stack.Screen name="tabs" component={TabShell} options={{ headerShown: false }} />
      <Stack.Screen name="settings" component={ProjectSettingsScreen} />
      <Stack.Screen name="destination" component={Destination} />
    </Stack.Navigator>
    <GlobalProjectSheet />
  </NavigationContainer></SafeAreaProvider></GestureHandlerRootView>;
}
registerRootComponent(Preview);
