import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Button, Platform, ScrollView, Text, View } from 'react-native';
import { Host, ScrollView as NativeScrollView, VStack } from '@expo/ui/swift-ui';
import { frame, padding } from '../../lib/ui/modifiers';
import { MarkdownView } from '../../components/native/MarkdownView';
import { content, details } from './fixture';

function Preview() {
  const [dark, setDark] = React.useState(false);
  const [extra, setExtra] = React.useState(false);
  const [loaded, error] = useFonts(Object.fromEntries(
    ['400Regular', '500Medium', '600SemiBold', '700Bold'].map(weight => [
      `DMSans_${weight}`, `http://127.0.0.1:4461/__preview/font/${weight}`,
    ]),
  ));
  React.useEffect(() => { if (loaded || error) void SplashScreen.hideAsync(); }, [loaded, error]);
  if (!loaded) return <Text>{error?.message ?? 'Loading preview'}</Text>;
  const markdown = <MarkdownView content={extra ? details : content} dark={dark} />;
  return <View style={{ flex: 1, paddingTop: 60, paddingBottom: 32, backgroundColor: dark ? '#1C1C1E' : '#fff' }}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
      <Button title={dark ? 'Light' : 'Dark'} onPress={() => setDark(!dark)} />
      <Button title={extra ? 'Long table' : 'Alignment'} onPress={() => setExtra(!extra)} />
    </View>
    {Platform.OS === 'ios'
      ? <Host style={{ flex: 1 }} colorScheme={dark ? 'dark' : 'light'}>
          <NativeScrollView><VStack alignment="leading" modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 16, vertical: 12 })]}>{markdown}</VStack></NativeScrollView>
        </Host>
      : <ScrollView contentContainerStyle={{ padding: 16 }}>{markdown}</ScrollView>}
  </View>;
}
registerRootComponent(Preview);
