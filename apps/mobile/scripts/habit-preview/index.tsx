import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Deck } from '../../components/native/deck/Deck';
import { HabitContributionCard } from '../../components/native/deck/cards/HabitContributionCard';
import { StudioCard } from '../../components/native/deck/cards/StudioCard';
import { useColorScheme } from '../../hooks/useColorScheme';
import { FONT_ASSETS } from '../../lib/fonts';
import { habitId } from './studio';

function Fixture() {
  const { width } = useWindowDimensions();
  const { colorScheme, setColorScheme } = useColorScheme();
  const [old, setOld] = React.useState(false);
  const [loaded] = useFonts(FONT_ASSETS);
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return <ActivityIndicator />;
  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colorScheme === 'dark' ? '#101310' : '#F1F2EB' }}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingVertical: 12, gap: 20 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change theme"
            onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
            style={{ padding: 12 }}>
            <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black' }}>Change theme</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Other habit deck"
            onPress={() => setOld(!old)}
            style={{ padding: 12 }}>
            <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black' }}>
              Other habit deck
            </Text>
          </Pressable>
        </View>
        <Deck
          key={String(old)}
          pages={
            old
              ? [{ id: 'habits', title: 'Daily rhythm', render: () => <StudioCard id="habits" /> }]
              : [
                  {
                    id: 'habit-contributions:' + habitId,
                    title: 'Guitar practice',
                    render: () => <HabitContributionCard habitId={habitId} />,
                  },
                ]
          }
          width={width}
          height={Math.round(((width - 48) * 4) / 3)}
          inset={24}
          scheme={colorScheme}
        />
        <Text style={{ padding: 24, color: colorScheme === 'dark' ? 'white' : 'black' }}>
          Synthetic habits · no account or network. Shared tracking, separate card designs.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <Fixture />
  </SafeAreaProvider>
));
