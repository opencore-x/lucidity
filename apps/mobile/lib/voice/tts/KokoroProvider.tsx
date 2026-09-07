import * as React from 'react';
import { Platform } from 'react-native';
import { useEnvStore } from '@/stores/envStore';
import { kokoroBridge } from './kokoroBridge';

/**
 * Mounts the on-device Kokoro engine (#293) ONLY while the user has it selected as the reply
 * voice. `KokoroInner` (which statically imports `react-native-executorch`) is `React.lazy`'d,
 * so the native module is imported at render time — where this ErrorBoundary can catch a missing
 * binary (voice deps not yet rebuilt in) and mark Kokoro unavailable, so `KokoroTts` transparently
 * falls back to the free device voice. Mount once, high in the tree (see app/_layout.tsx).
 */

const KokoroInner = React.lazy(() => import('./KokoroInner'));

class KokoroBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    kokoroBridge.setStatus({
      available: false,
      isReady: false,
      error: 'Kokoro voice needs a native rebuild (run luc-ios). Using the device voice for now.',
    });
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function KokoroProvider() {
  const enabled = useEnvStore((s) => s.kokoroEnabled);
  // Only mount (and thus download ~300 MB + load the model) once the user has enabled Kokoro in
  // Settings — never unprompted at launch.
  //
  // The platform check is a backstop rather than the gate. Android's Voice settings offer no
  // Kokoro row at all (`resolveTtsEngine` hands Android `expo-speech`), but `kokoroEnabled` is
  // persisted per install and nothing stops a flag from arriving some other way: a restored
  // backup, a future sync, a debug build. Mounting on that flag started a ~300 MB fetch that
  // never finished and showed as "Preparing…" with no error and no voice, which is the one
  // failure worth making unreachable rather than merely unlikely.
  if (!enabled || Platform.OS !== 'ios') return null;
  return (
    <KokoroBoundary>
      <React.Suspense fallback={null}>
        <KokoroInner />
      </React.Suspense>
    </KokoroBoundary>
  );
}
