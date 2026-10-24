import * as React from 'react';
import { ActivityIndicator, AppState, Image, Platform, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { FileText } from 'lucide-react-native';
import type { Artifact } from '@lucidity/shared';
import { notesBackend, type NotesBackend } from '@/lib/notes';
import type { ArtifactPreview } from '@/modules/icloud-vault/src/ICloudVault.types';
import { FONTS } from '@/lib/fonts';
import { useCodeColumn } from '@/components/native/lucidChatShared';

export function ArtifactCards({ artifacts, dark, backend = notesBackend }: {
  artifacts: Artifact[]; dark: boolean; backend?: NotesBackend;
}) {
  const { content } = useCodeColumn();
  return <View style={{ width: content, gap: 12 }}>
    {artifacts.map((artifact) => <ArtifactCard key={artifact.id} artifact={artifact} dark={dark} backend={backend} />)}
  </View>;
}

function ArtifactCard({ artifact, dark, backend }: { artifact: Artifact; dark: boolean; backend: NotesBackend }) {
  const router = useRouter();
  const [preview, setPreview] = React.useState<ArtifactPreview>();
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [acting, setActing] = React.useState(false);
  const refresh = React.useRef<() => void>(() => {});
  const actionInFlight = React.useRef(false);
  const foreground = dark ? '#F5F5F5' : '#171717';
  const muted = dark ? '#A6A6AC' : '#626269';
  const accent = dark ? '#64A8FF' : '#075CC8';

  React.useEffect(() => {
    let disposed = false, generation = 0, current: ArtifactPreview | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = (value?: ArtifactPreview) => { if (value) void backend.releaseArtifact?.(value.uri).catch(() => {}); };
    const load = async () => {
      const turn = ++generation;
      setLoading(true); setError('');
      try {
        if (!backend.prepareArtifact) throw new Error(Platform.OS === 'ios'
          ? 'Enable your iCloud Notes vault to open this attachment.'
          : 'This file is saved in your iCloud Notes vault. Open it on an Apple device.');
        const next = await backend.prepareArtifact(artifact);
        if (disposed || turn !== generation) { release(next); return; }
        release(current); current = next; setPreview(next);
      } catch (failure) {
        if (!disposed && turn === generation) setError(failure instanceof Error ? failure.message : 'Could not open this attachment. Try again.');
      } finally { if (!disposed && turn === generation) setLoading(false); }
    };
    refresh.current = () => { void load(); };
    void load();
    const unsubscribe = backend.subscribe?.((reason) => {
      if (reason === 'account') {
        generation++; release(current); current = undefined; setPreview(undefined);
      }
      if (!current) { clearTimeout(timer); timer = setTimeout(() => { void load(); }, 400); }
    });
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active' && !current) void load(); });
    return () => { disposed = true; generation++; clearTimeout(timer); unsubscribe?.(); subscription.remove(); release(current); };
  }, [artifact, backend]);

  async function present(action: 'preview' | 'export') {
    if (actionInFlight.current) return;
    actionInFlight.current = true; setActing(true); setError('');
    try {
      if (!backend.presentArtifact) throw new Error('Opening attachments requires the latest iCloud Notes build.');
      await backend.presentArtifact(artifact, action);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not open this file. Try sharing a copy.'); }
    finally { actionInFlight.current = false; setActing(false); }
  }
  const size = artifact.size < 1024 * 1024 ? `${Math.max(1, Math.ceil(artifact.size / 1024))} KB` : `${(artifact.size / (1024 * 1024)).toFixed(1)} MB`;


  return <View style={{ borderRadius: 18, padding: 14, gap: 9, backgroundColor: dark ? '#202023' : '#F0F0F3', borderWidth: 1, borderColor: dark ? '#37373C' : '#DDDEE3' }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${artifact.name}`} disabled={!preview || acting}
      onPress={() => void present('preview')} style={{ minHeight: 44, gap: 10 }}>
      {preview?.thumbnailUri ? <Image source={{ uri: preview.thumbnailUri }} accessibilityLabel={artifact.caption ?? artifact.name}
        style={{ width: '100%', height: 210, borderRadius: 8 }} resizeMode="contain" /> : <FileText size={28} color={muted} />}
      <Text style={{ color: foreground, fontSize: 17, fontFamily: FONTS.semibold }}>{artifact.name}</Text>
    </Pressable>
    {artifact.caption ? <Text style={{ color: foreground, fontSize: 15, fontFamily: FONTS.regular }}>{artifact.caption}</Text> : null}
    <Text style={{ color: muted, fontSize: 13 }}>{size} · Saved in Notes</Text>
    {loading || acting ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <ActivityIndicator size="small" color={muted} /><Text style={{ color: muted }}>{acting ? 'Opening…' : 'Looking in iCloud…'}</Text>
    </View> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: muted, fontSize: 14 }}>{error}</Text> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -10 }}>
      {preview ? <>
        <ArtifactAction label="Open" name={artifact.name} color={accent} disabled={acting} onPress={() => void present('preview')} />
        <ArtifactAction label="Share" name={artifact.name} color={accent} disabled={acting} onPress={() => void present('export')} />
        <ArtifactAction label="Show in Notes" name={artifact.name} color={accent} disabled={acting} onPress={() => router.push({ pathname: '/(tabs)/(dashboard)/notes', params: { file: preview.path } })} />
      </> : backend.prepareArtifact ? <ArtifactAction label="Try again" name={artifact.name} color={accent} disabled={loading} onPress={() => refresh.current()} /> : null}
    </View>
  </View>;
}

function ArtifactAction({ label, name, color, onPress, disabled }: {
  label: string; name: string; color: string; onPress: () => void; disabled: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${name}`}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, opacity: disabled ? 0.5 : 1 }}>
    <Text style={{ color, fontSize: 15, fontFamily: FONTS.semibold }}>{label}</Text>
  </Pressable>;
}
