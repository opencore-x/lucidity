import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import * as FileSystem from 'expo-file-system/legacy';
import { useFonts } from 'expo-font';
import { Button, ScrollView, Text, View } from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Image } from '@expo/ui/swift-ui';
import {
  ChatSurface,
  HeaderTitle,
  fabGlass,
} from '../../components/native/lucidChat';
import { ChatSwitchTransition } from '../../components/code/ChatSwitchTransition';
import { ChatGlow } from '../../components/native/ChatGlow';
import { StatusBanner } from '../../components/native/StatusBanner';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { BAR_RESERVED, BAR_SAFE_AREA_OVERLAP, TAB_BAR_BOTTOM_PADDING } from '../../components/tabbar/barGeometry';
import { PILL_HEIGHT } from '../../components/tabbar/theme';
import { useComputerDraftStore } from '../../stores/computerDraftStore';
import type { AskMessage } from '../../hooks/useLucidAsk';
import type { ComposerImage } from '../../lib/imageAttachments';
import { useCodeMessageReply } from '../../hooks/useCodeMessageReply';
import { replyFixtureMessages, useComputerStore } from './mocks';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
// Synthetic account only. Exercise the real composer draft hydration without real services.
useComputerDraftStore.setState({ account: 'preview-account', hydrated: true, drafts: {} });
const imageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAApElEQVR4nO3QQQ0AIBDAsJOCVKQiBQd82aPJBCydtY8ezfeDeIAAAQIEKBwgQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQD+76LADK6a6FXMAAAAASUVORK5CYII=';
const origin = 'http://127.0.0.1:4381';
const fonts = Object.fromEntries(
  ['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(
    (weight) => [`DMSans_${weight}`, `${origin}/__preview/font/${weight}`],
  ),
);
function Menu({ navigation }: any) {
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
      <Button
        title="Appearance"
        onPress={() =>
          setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')
        }
      />
      {['Main', 'Worktree', 'Loading Main', 'Creating worktree', 'Running setup', 'Setup failed', 'History', 'Queued image', 'Tagged reply', 'Reply unavailable'].map((state) => (
        <Button
          key={state}
          title={state}
          onPress={() => navigation.navigate('chat', { state })}
        />
      ))}
    </ScrollView>
  );
}
function Chat({ navigation, route }: any) {
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const state = route.params.state;
  const replyPreview = state === 'Tagged reply' || state === 'Reply unavailable';
  const main = state === 'Main' || state === 'Loading Main' || replyPreview;
  const preparing = state === 'Creating worktree' || state === 'Running setup';
  const queuedImage = state === 'Queued image';
  const draftKey = replyPreview ? state : queuedImage ? 'keyboard-image' : `empty-${main ? 'main' : 'worktree'}`;
  const reply = useCodeMessageReply(draftKey, replyPreview
    ? { account: 'preview-account', computer: 'preview-computer', repoId: 'preview/main', revision: '0' }
    : undefined);
  React.useLayoutEffect(() => {
    const { presence } = useComputerStore.getState();
    useComputerStore.setState({ presence: {
      ...presence, runtime: { features: state === 'Reply unavailable' ? [] : ['message-replies'] },
    } });
  }, [state]);
  const [imageReady, setImageReady] = React.useState(!queuedImage);
  React.useEffect(() => {
    if (!queuedImage) return;
    let current = true;
    void (async () => {
      const uri = `${FileSystem.cacheDirectory}keyboard-preview.png`;
      await FileSystem.writeAsStringAsync(uri, imageBase64, { encoding: FileSystem.EncodingType.Base64 });
      if (!current) return;
      const image: ComposerImage = { uri, mediaType: 'image/png', dataBase64: imageBase64 };
      useComputerDraftStore.getState().put(draftKey, { text: '', images: [image] });
      setImageReady(true);
    })();
    return () => { current = false; };
  }, [queuedImage, draftKey]);
  const [messages, setMessages] = React.useState<AskMessage[]>(() => replyPreview ? replyFixtureMessages : state === 'History'
    ? Array.from({ length: 30 }, (_, i): AskMessage => ({ id: `history-${i}`, role: 'user', state: 'done', text: `Earlier message ${i}. Review the keyboard and keep the draft while scrolling.` }))
    : queuedImage ? Array.from({ length: 3 }, (_, i): AskMessage[] => [
      { id: `prompt-${i}`, role: 'user', text: `Queued request ${i + 1}: review the pending changes and preserve this draft.` },
      { id: `queued-${i}`, role: 'lucid', text: '', state: 'queued', requestId: `receipt-${i}` },
    ]).flat() : []);
  React.useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <HeaderTitle
          title="lucidity"
          subtitle={main ? 'Main' : 'Worktree'}
          scheme={colorScheme}
        />
      ),
    });
  }, [main, colorScheme, navigation]);
  if (!imageReady) return <Text>Preparing image fixture</Text>;
  return (
    <View style={{ flex: 1 }}>
      <ChatGlow active={preparing} scheme={colorScheme} variant="create" />
      <ChatSwitchTransition scheme={colorScheme}>
        {(onReady) => (
          <ChatSurface
            onReady={onReady}
            messages={messages}
            codeReply={replyPreview ? reply : undefined}
            sending={false}
            emptyHint=""
            draftKey={draftKey}
            emptyTip={
              state === 'Setup failed'
                ? undefined
                : main
                  ? 'Try a worktree for independent work'
                  : 'Ask Lucid to review your changes'
            }
            emptyNote={
              state === 'Setup failed'
                ? {
                    title: 'Worktree',
                    body: 'The setup command did not finish.',
                    action: {
                      label: 'Retry setup',
                      onPress: () =>
                        navigation.setParams({ state: 'Worktree' }),
                    },
                  }
                : undefined
            }
            dark={colorScheme === 'dark'}
            scheme={colorScheme}
            composerRole="code"
            onSubmit={(text, images, _later, tagged) =>
              setMessages(previous => [
                ...(replyPreview ? previous : []),
                { id: `preview-user-${previous.length}`, role: 'user', text,
                  images: images?.map(({ uri }) => ({ uri })), state: 'done', replyTo: tagged?.source, codeReply: tagged },
              ])
            }
            topInset={insets.top + 44}
            bottomInset={BAR_RESERVED}
            placeholder={
              main
                ? 'You are working in main checkout'
                : 'You are working in a worktree'
            }
            fab={
              <>
                <Image
                  systemName="square.stack"
                  size={24}
                  color="#0A84FF"
                  modifiers={fabGlass(56)}
                />
                <Image
                  systemName="ellipsis"
                  size={24}
                  color="#0A84FF"
                  modifiers={fabGlass(56)}
                />
              </>
            }
          />
        )}
      </ChatSwitchTransition>
      <StatusBanner state="healthy" activityLabel={preparing
        ? state === 'Running setup' ? 'Running worktree setup…' : 'Preparing worktree…'
        : undefined} machine="Preview computer" topInset={insets.top + 44}
        onReconnect={() => {}} colorScheme={colorScheme} />
      <View accessible accessibilityLabel="Preview bottom navigation" pointerEvents="none"
        style={{ position: 'absolute', left: 16, right: 16,
          bottom: Math.max(0, insets.bottom + TAB_BAR_BOTTOM_PADDING - BAR_SAFE_AREA_OVERLAP),
          height: PILL_HEIGHT, borderRadius: PILL_HEIGHT / 2, backgroundColor: '#555',
          alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#fff' }}>Preview bottom navigation</Text>
      </View>
    </View>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded, failure] = useFonts(fonts);
  React.useEffect(() => {
    if (loaded || failure) void SplashScreen.hideAsync();
  }, [loaded, failure]);
  if (!loaded) return <Text>{failure?.message ?? 'Loading preview'}</Text>;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={client}>
          <NavigationContainer theme={NAV_THEME[colorScheme]}>
            <Stack.Navigator
              screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}
            >
              <Stack.Screen
                name="menu"
                component={Menu}
                options={{ title: 'Empty chat preview' }}
              />
              <Stack.Screen
                name="chat"
                component={Chat}
                options={{
                  headerTransparent: true,
                  headerShadowVisible: false,
                }}
              />
            </Stack.Navigator>
          </NavigationContainer>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
registerRootComponent(Preview);
