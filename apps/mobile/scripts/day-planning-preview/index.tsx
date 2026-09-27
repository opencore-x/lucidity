import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NavigationContext, type NavigationProp, type ParamListBase } from 'expo-router/react-navigation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DayPlanningScreen } from '../../components/day-planning/screen';
import { useColorScheme } from '../../hooks/useColorScheme';
import { FONTS } from '../../lib/fonts';
import { getApiUrl } from './api';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const navigation = { isFocused: () => true, addListener: () => () => {} } as unknown as NavigationProp<ParamListBase>;
function Preview() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const [fonts, fontError] = useFonts(Object.fromEntries(Object.entries(FONTS).map(([weight, family]) => [family, `${getApiUrl()}/__preview/font/${weight}`])));
  React.useEffect(() => { if (fonts) void SplashScreen.hideAsync(); }, [fonts]);
  if (fontError) return <Text>{fontError.message}</Text>;
  if (!fonts) return <ActivityIndicator />;
  return <SafeAreaView style={{ flex: 1, backgroundColor: colorScheme === 'dark' ? '#0A0A0A' : 'white' }}>
    <View style={{ padding: 12, flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black' }}>Synthetic daily plan</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Toggle appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}>
        <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black' }}>Appearance</Text>
      </Pressable>
    </View>
    <DayPlanningScreen />
  </SafeAreaView>;
}
registerRootComponent(() => <SafeAreaProvider><QueryClientProvider client={client}>
  <NavigationContext.Provider value={navigation}><Preview /></NavigationContext.Provider>
</QueryClientProvider></SafeAreaProvider>);
