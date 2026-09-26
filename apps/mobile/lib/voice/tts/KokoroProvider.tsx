import * as React from 'react';
import { Platform } from 'react-native';
import { useEnvStore } from '@/stores/envStore';
import { useAndroidVoiceModels } from '../androidVoiceModels';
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
      error: 'Kokoro could not load. Check the model download and install the latest app build.',
    });
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function AndroidKokoroProvider() {
  const enabled = useEnvStore((s) => s.androidKokoroEnabled);
  const models = useAndroidVoiceModels();
  if (!enabled || !models.kokoroFiles || !models.kokoro.installed) return null;
  return (
    <KokoroBoundary>
      <React.Suspense fallback={null}>
        <KokoroInner files={models.kokoroFiles} />
      </React.Suspense>
    </KokoroBoundary>
  );
}

export function KokoroProvider() {
  const enabled = useEnvStore((s) => s.kokoroEnabled);
  if (Platform.OS === 'android') return <AndroidKokoroProvider />;
  if (!enabled || Platform.OS !== 'ios') return null;
  return (
    <KokoroBoundary>
      <React.Suspense fallback={null}>
        <KokoroInner />
      </React.Suspense>
    </KokoroBoundary>
  );
}
