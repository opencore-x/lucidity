import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import {
  ActivityIndicator,
  LogBox,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CardStudioProvider } from '../../hooks/useCardStudio';
import { useColorScheme } from '../../hooks/useColorScheme';
import { useGoals } from '../../hooks/useGoals';
import { FONTS } from '../../lib/fonts';
import { NAV_THEME } from '../../lib/theme';
import { Deck } from '../../components/native/deck/Deck';
import { GoalCard } from '../../components/native/deck/cards/GoalCard';
import { GoalScreen } from '../../components/goals/goal-screen';
import CardInfo from '../../app/card-info';
import CardStudio from '../../app/card-studio';
import { getApiUrl } from './api';
import { navigationRef, navigationChanged } from './router';
// Standalone Metro has no Expo devtools websocket. Its warning covers Android's form footer.
LogBox.ignoreLogs(['Failed to initialize devtools client']);
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const Stack = createNativeStackNavigator();
function DeckPreview() {
  const goals = useGoals();
  const { width } = useWindowDimensions();
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: NAV_THEME[colorScheme].colors.background }}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 18, paddingVertical: 12 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change theme"
            onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
            style={{ padding: 12 }}>
            <Text maxFontSizeMultiplier={1.2} style={{ color: NAV_THEME[colorScheme].colors.text }}>
              Change theme
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New goal"
            onPress={() => navigationRef.navigate('goal')}
            style={{ padding: 12 }}>
            <Text maxFontSizeMultiplier={1.2} style={{ color: NAV_THEME[colorScheme].colors.text }}>
              New goal
            </Text>
          </Pressable>
        </View>
        <Deck
          width={width}
          height={Math.round(((width - 48) * 4) / 3)}
          inset={24}
          scheme={colorScheme}
          pages={
            goals.data?.goals.length
              ? goals.data.goals.map(({ goal }) => ({
                  id: `goals:${goal.id}`,
                  title: goal.title,
                  render: () => <GoalCard goalId={goal.id} />,
                }))
              : [{ id: 'goals', title: 'Goals', render: () => <GoalCard /> }]
          }
        />
        <Text
          maxFontSizeMultiplier={1.2}
          style={{ padding: 24, color: NAV_THEME[colorScheme].colors.text }}>
          Local goal fixture · synthetic sources
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [fonts, error] = useFonts(
    Object.fromEntries(
      Object.entries(FONTS).map(([weight, family]) => [
        family,
        `${getApiUrl()}/__preview/font/${weight}`,
      ])
    )
  );
  React.useEffect(() => {
    if (fonts) void SplashScreen.hideAsync();
  }, [fonts]);
  if (error) return <Text>{error.message}</Text>;
  if (!fonts) return <ActivityIndicator />;
  return (
    <NavigationContainer
      ref={navigationRef}
      onStateChange={navigationChanged}
      theme={NAV_THEME[colorScheme]}>
      <Stack.Navigator screenOptions={{ headerLargeTitle: false }}>
        <Stack.Screen name="deck" component={DeckPreview} options={{ headerShown: false }} />
        <Stack.Screen name="goal" component={GoalScreen} />
        <Stack.Screen name="card-info" component={CardInfo} />
        <Stack.Screen name="card-studio" component={CardStudio} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
registerRootComponent(() => (
  <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <CardStudioProvider>
          <Preview />
        </CardStudioProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  </GestureHandlerRootView>
));
