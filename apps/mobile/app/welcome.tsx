import { WelcomeScreen } from '@/components/welcome/WelcomeScreen';

/**
 * Onboarding, shown once after the first sign-in. The screen itself lives in
 * `components/welcome/`, which is what lets Android have its own implementation:
 * Metro resolves `.android.tsx` on an import specifier, but NOT on the
 * `require.context` expo-router uses to enumerate routes. A `welcome.android.tsx`
 * sitting here would be bundled into the iOS app as well. See CLAUDE.md.
 */
export default function Welcome() {
  return <WelcomeScreen />;
}
