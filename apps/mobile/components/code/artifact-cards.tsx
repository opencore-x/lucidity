import * as React from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, AppState, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useRouter } from 'expo-router';
import { Play, FileText } from 'lucide-react-native';
import type { Artifact } from '@lucidity/shared';
import { notesBackend, type NotesBackend } from '@/lib/notes';
import { artifactPreviews } from '@/lib/notes/artifactPreviews';
import { FONTS } from '@/lib/fonts';
import { useCodeColumn } from '@/components/native/lucidChatShared';
import { ArtifactMenu } from './artifact-menu';

export function ArtifactCards({ artifacts, dark, backend = notesBackend }: {
  artifacts: Artifact[]; dark: boolean; backend?: NotesBackend;
}) {
  const { content } = useCodeColumn();
  const [reduceTransparency, setReduceTransparency] = React.useState(true);
  React.useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(value => {
      if (active) setReduceTransparency(value);
    }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    return () => { active = false; subscription.remove(); };
  }, []);
  const glass = !reduceTransparency && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  return <View style={{ width: content, gap: 8 }}>
    {artifacts.map((artifact) => <ArtifactCard key={artifact.id} artifact={artifact} dark={dark} backend={backend} glass={glass} />)}
  </View>;
}

function ArtifactCard({ artifact, dark, backend, glass }: { artifact: Artifact; dark: boolean; backend: NotesBackend; glass: boolean }) {
  const router = useRouter();
  const { id, path, size: bytes, name, mediaType } = artifact;
  const file = React.useMemo(() => ({ id, path, size: bytes, name, mediaType }), [id, path, bytes, name, mediaType]);
  const cache = artifactPreviews(backend, Platform.OS === 'ios'
    ? 'Enable your iCloud Notes vault to open this attachment.'
    : 'This file is saved in your iCloud Notes vault. Open it on an Apple device.');
  const subscribe = React.useCallback((listener: () => void) => cache.watch(file, listener), [cache, file]);
  const snapshot = React.useCallback(() => cache.get(file), [cache, file]);
  const { preview, error, loading } = React.useSyncExternalStore(subscribe, snapshot, snapshot);
  const [acting, setActing] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const actionInFlight = React.useRef(false);
  const foreground = dark ? '#F5F5F5' : '#171717';
  const muted = dark ? '#A6A6AC' : '#626269';

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') cache.retry(file);
    });
    return () => subscription.remove();
  }, [cache, file]);

  function showFailure(message: string) {
    Alert.alert('Attachment unavailable', message, [
      { text: 'Cancel', style: 'cancel' },
      ...(backend.prepareArtifact && !preview ? [{ text: 'Try again', onPress: () => cache.retry(file) }] : []),
    ]);
  }

  async function present(action: 'preview' | 'export') {
    if (actionInFlight.current) return;
    actionInFlight.current = true; setActing(true);
    try {
      if (!backend.presentArtifact) throw new Error('Opening attachments requires the latest iCloud Notes build.');
      await backend.presentArtifact(artifact, action);
    } catch (failure) { showFailure(failure instanceof Error ? failure.message : 'Could not open this file. Try sharing a copy.'); }
    finally { actionInFlight.current = false; setActing(false); }
  }
  const size = artifact.size < 1024 * 1024 ? `${Math.max(1, Math.ceil(artifact.size / 1024))} KB` : `${(artifact.size / (1024 * 1024)).toFixed(1)} MB`;
  const format = artifact.name.includes('.') ? artifact.name.split('.').pop()!.toUpperCase() : 'File';

  return <View testID={`artifact-card-${artifact.id}`} style={styles.card}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {glass ? <GlassView colorScheme={dark ? 'dark' : 'light'} glassEffectStyle="regular" style={styles.surface} />
        : <View style={[styles.surface, { backgroundColor: dark ? '#202023' : '#F0F0F3',
          borderWidth: StyleSheet.hairlineWidth, borderColor: dark ? '#44444B' : '#DADAE0' }]} />}
    </View>
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={error ? `Attachment unavailable: ${artifact.name}` : `Open ${artifact.name}`} accessibilityHint={error || 'Opens the full attachment'}
        accessibilityState={{ disabled: loading || acting, busy: loading || acting }} disabled={loading || acting}
        onPress={() => error ? showFailure(error) : void present('preview')} style={({ pressed }) => [styles.open, { opacity: pressed ? 0.6 : 1 }]}>
        <View accessible={false} style={[styles.thumbnail, { backgroundColor: dark ? '#FFFFFF0C' : '#00000006' }]}>
          {preview?.thumbnailUri ? <Image source={{ uri: preview.thumbnailUri }} accessible={false}
            style={styles.thumbnailImage} resizeMode="contain" /> : artifact.mediaType.startsWith('video/') ? <Play size={24} color={muted} /> : <FileText size={24} color={muted} />}
          {loading || acting ? <View style={[styles.loadingOverlay, { backgroundColor: dark ? '#202023CC' : '#F0F0F3CC' }]}>
            <ActivityIndicator size="small" color={muted} />
          </View> : null}
        </View>
        <View style={styles.identity}>
          <Text numberOfLines={expanded ? undefined : 2} style={[styles.name, { color: foreground }]}>{artifact.name}</Text>
          <Text numberOfLines={1} style={[styles.metadata, { color: muted }]}>
            {acting ? 'Opening…' : loading ? 'Loading…' : error ? 'Unavailable · Tap for details' : `${format} · ${size}`}
          </Text>
        </View>
      </Pressable>
      <ArtifactMenu name={artifact.name} dark={dark} ready={!!preview} busy={acting} expanded={expanded}
        onToggleDetails={() => setExpanded(value => !value)} onShare={() => void present('export')}
        onShowInNotes={() => { if (preview) router.push({ pathname: '/(tabs)/(dashboard)/notes', params: { file: preview.path } }); }} />
    </View>
    {artifact.caption ? <Text numberOfLines={expanded ? undefined : 2} style={[styles.caption, { color: muted }]}>{artifact.caption}</Text> : null}
    {expanded ? <Text style={[styles.metadata, { color: muted }]}>Saved in Notes</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, padding: 12, gap: 8 },
  surface: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: 22 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  open: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumbnail: { width: 48, height: 56, borderRadius: 10, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumbnailImage: { width: 48, height: 56 },
  identity: { flex: 1, gap: 4 },
  name: { fontSize: 15, fontFamily: FONTS.semibold },
  metadata: { fontSize: 12, fontFamily: FONTS.regular, flexShrink: 1 },
  caption: { fontSize: 13, fontFamily: FONTS.regular },
  loadingOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
});
