import { Stack } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

/**
 * The landing point for Clerk's OAuth redirect (`lucidity://sso-callback`).
 *
 * Usually invisible: `WebBrowser.openAuthSessionAsync` intercepts the redirect and
 * resolves the promise inside `startSSOFlow`, so this route never mounts. It exists
 * for the case where the system hands the deep link to a cold app instead, which on
 * Android is not rare. Without a route there, expo-router shows its unmatched-route
 * screen mid-sign-in, which reads as the login having failed.
 *
 * It deliberately does nothing but wait. Clerk finishes the session on its own, the
 * root layout's `Stack.Protected` swaps the tree when `isSignedIn` flips, and this
 * screen stops being a route. Anything clever here would race that.
 */
export default function SSOCallback() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.root}>
        <ActivityIndicator />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' },
});
