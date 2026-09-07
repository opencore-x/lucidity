// TEMPORARY, ANDROID AUDIT ONLY (see issue #316). Delete this file and revert
// app/(auth)/sign-in.tsx when done.
//
// The real sign-in form is `components/sign-in-form.tsx`, which is built on
// @expo/ui/swift-ui and therefore renders nothing on Android. This is the same
// Clerk flow (`signIn.create` then `setActive`) in plain React Native so the
// signed-in screens can actually be reached on an emulator.
import { useSignIn, useSSO, type StartSSOFlowParams } from '@clerk/clerk-expo';
import { ssoRedirectUrl } from '@/lib/auth/redirect';
import * as WebBrowser from 'expo-web-browser';
import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

WebBrowser.maybeCompleteAuthSession();

// A Clerk sign_in_token, for jumping straight past the login screen on an emulator. It used
// to be pasted in here as a literal, which put a real credential in the working tree where
// one `git add -A` would commit it. Mint a fresh one and pass it in the environment instead:
//   EXPO_PUBLIC_ANDROID_TEST_TICKET=<token> pnpm dev
// The button hides itself when it is unset, so a normal build never shows it.
const TICKET = process.env.EXPO_PUBLIC_ANDROID_TEST_TICKET ?? '';

type Strategy = Extract<
  StartSSOFlowParams['strategy'],
  'oauth_google' | 'oauth_github' | 'oauth_apple'
>;

export function AndroidSignInForm() {
  const { signIn, setActive, isLoaded } = useSignIn();
  const { startSSOFlow } = useSSO();

  React.useEffect(() => {
    void WebBrowser.warmUpAsync();
    return () => {
      void WebBrowser.coolDownAsync();
    };
  }, []);
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const handleSubmit = React.useCallback(async () => {
    if (!isLoaded || busy) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await signIn.create({ identifier: email, password });
      if (attempt.status === 'complete') {
        await setActive({ session: attempt.createdSessionId });
        return;
      }
      setError(`Clerk returned status "${attempt.status}" (needs a second factor?)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : JSON.stringify(err));
    } finally {
      setBusy(false);
    }
  }, [isLoaded, busy, signIn, setActive, email, password]);

  // Clerk sign-in token for the Google-linked account, minted server-side with
  // CLERK_SECRET_KEY. `strategy: 'ticket'` is Clerk's supported way to sign in without
  // the OAuth browser round-trip, which is what fails on Android (see below).
  const onTicket = React.useCallback(async () => {
    if (!isLoaded || busy) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await signIn.create({ strategy: 'ticket', ticket: TICKET });
      if (attempt.status === 'complete') {
        await setActive({ session: attempt.createdSessionId });
        return;
      }
      setError(`ticket sign-in status: ${attempt.status}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : JSON.stringify(err));
    } finally {
      setBusy(false);
    }
  }, [isLoaded, busy, signIn, setActive]);

  const onSocial = React.useCallback(
    (strategy: Strategy) => async () => {
      // Android's auth session is a JS polyfill with a module-level lock, so a second tap
      // while the browser is open throws "WebBrowser is already open" instead of no-oping.
      if (busy) return;
      setBusy(true);
      setError(null);
      const redirectUrl = ssoRedirectUrl();
      try {
        const res = await startSSOFlow({ strategy, redirectUrl });
        const { createdSessionId, setActive: ssoSetActive, signIn: si, signUp: su } = res as any;

        if (createdSessionId && ssoSetActive) {
          await ssoSetActive({ session: createdSessionId });
          return;
        }

        // Clerk's transfer flow: OAuth succeeded but there is no session yet because
        // the account still needs creating (or a field). Complete it rather than
        // reporting "no session".
        if (su && su.status === 'missing_requirements' && su.missingFields?.length === 0) {
          const done = await su.create({ transfer: true });
          if (done.createdSessionId) {
            await res.setActive?.({ session: done.createdSessionId });
            return;
          }
        }

        setError(
          [
            `redirectUrl: ${redirectUrl}`,
            `browser: ${res.authSessionResult?.type ?? 'n/a'}`,
            `signIn.status: ${si?.status ?? 'n/a'}`,
            `signUp.status: ${su?.status ?? 'n/a'}`,
            `missingFields: ${JSON.stringify(su?.missingFields ?? [])}`,
            `unverifiedFields: ${JSON.stringify(su?.unverifiedFields ?? [])}`,
          ].join('\n')
        );
      } catch (err) {
        setError(
          `redirectUrl: ${redirectUrl}\n` +
            (err instanceof Error ? err.message : JSON.stringify(err))
        );
      } finally {
        setBusy(false);
      }
    },
    [busy, startSSOFlow]
  );

  return (
    <View style={styles.root}>
      <Text style={styles.title}>Welcome back</Text>
      <Text style={styles.subtitle}>Android audit build. Plain RN form, real Clerk session.</Text>

      <TextInput
        style={styles.input}
        placeholder="Email"
        placeholderTextColor="#8E8E93"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        inputMode="email"
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        placeholderTextColor="#8E8E93"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        onSubmitEditing={handleSubmit}
      />

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable
        style={({ pressed }) => [styles.button, (pressed || busy) && styles.buttonPressed]}
        onPress={handleSubmit}
        disabled={busy}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Sign in</Text>}
      </Pressable>

      <View style={styles.dividerRow}>
        <View style={styles.rule} />
        <Text style={styles.dividerText}>or continue with</Text>
        <View style={styles.rule} />
      </View>

      {TICKET ? (
        <Pressable style={styles.ticket} onPress={onTicket} disabled={busy}>
          <Text style={styles.ticketText}>Sign in with the dev ticket</Text>
        </Pressable>
      ) : null}

      <View style={styles.socialRow}>
        <Pressable style={styles.social} onPress={onSocial('oauth_google')} disabled={busy}>
          <Text style={styles.socialText}>Google</Text>
        </Pressable>
        <Pressable style={styles.social} onPress={onSocial('oauth_github')} disabled={busy}>
          <Text style={styles.socialText}>GitHub</Text>
        </Pressable>
        <Pressable style={styles.social} onPress={onSocial('oauth_apple')} disabled={busy}>
          <Text style={styles.socialText}>Apple</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, backgroundColor: '#000' },
  title: { color: '#fff', fontSize: 28, fontWeight: '700', marginBottom: 6 },
  subtitle: { color: '#8E8E93', fontSize: 14, marginBottom: 28 },
  input: {
    backgroundColor: '#1C1C1E',
    color: '#fff',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 12,
  },
  error: { color: '#FF453A', fontSize: 12, marginBottom: 12, fontFamily: 'monospace' },
  button: {
    backgroundColor: '#0A84FF',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonPressed: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 24 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: '#3A3A3C' },
  dividerText: { color: '#8E8E93', fontSize: 13, marginHorizontal: 12 },
  socialRow: { flexDirection: 'row', gap: 10 },
  social: {
    flex: 1,
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  socialText: { color: '#fff', fontSize: 15, fontWeight: '500' },
  ticket: {
    backgroundColor: '#30D158',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 16,
  },
  ticketText: { color: '#000', fontSize: 15, fontWeight: '600' },
});
