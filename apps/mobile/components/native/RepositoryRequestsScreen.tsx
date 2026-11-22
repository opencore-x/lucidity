import { useEffect, useRef, useState } from 'react';
import { ScrollView, View, Text, Pressable, RefreshControl, Image } from 'react-native';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, Button, Text as NativeText, TextInput, useNativeState } from '@expo/ui';
import { uuidv7 } from 'uuidv7';
import { repositoryRequestStatus, RequestImagesSchema, REQUEST_IMAGE_LIMIT, type RequestImage, type RepositoryRequest, type ParticipantIdentity } from '@lucidity/shared';
import { useRepositoryRequests, useRepositoryRequestImages } from '@/hooks/useRepositoryRequests';
import { pickFromLibrary } from '@/lib/imageAttachments';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { RNMonogram } from './RNMonogram';
import { HeaderGlassButton } from './HeaderGlassButton';
import { NATIVE_FONTS } from '@/lib/fonts';

function Action({ title, onPress, disabled = false, variant = 'text' }: { title: string; onPress: () => void; disabled?: boolean; variant?: 'filled' | 'outlined' | 'text' }) {
  const { colorScheme } = useColorScheme();
  return <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme}>
    <Button onPress={onPress} disabled={disabled} variant={variant}><NativeText style={{ paddingVertical: 14 }}>{title}</NativeText></Button>
  </Host>;
}
function PromptInput({ busy, send }: { busy: boolean; send: (prompt: string, id: string, images: RequestImage[]) => Promise<void> }) {
  const text = useNativeState('');
  const [images, setImages] = useState<(RequestImage & { id: string })[]>([]), [picking, setPicking] = useState(false);
  const submission = useRef({ id: uuidv7(), prompt: '', images });
  const pickingRef = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [error, setError] = useState('');
  const { colorScheme } = useColorScheme();
  return <View style={{ gap: 12 }}>
    <Host matchContents={{ vertical: true }} style={{ width: '100%', minHeight: 180 }} colorScheme={colorScheme}>
      <TextInput value={text} multiline maxLength={100000} editable={!busy} placeholder="What would you like their agent to do?" textStyle={{ color: COLORS[colorScheme].foreground, fontSize: 17 }} />
    </Host>
    <Action title={picking ? 'Preparing screenshots…' : 'Attach screenshots'} disabled={busy || picking || images.length >= REQUEST_IMAGE_LIMIT} onPress={() => {
      if (pickingRef.current) return;
      pickingRef.current = true; setPicking(true); setError('');
      void pickFromLibrary(REQUEST_IMAGE_LIMIT - images.length).then(picked => {
        const additions = picked.map(image => ({ id: uuidv7(), mediaType: image.mediaType, dataBase64: image.dataBase64 }));
        const next = [...images, ...additions];
        if (!RequestImagesSchema.safeParse(next.map(({ id: _id, ...image }) => image)).success) throw Error('Screenshots exceed the 6 MB request limit. Choose fewer or smaller images.');
        if (alive.current) setImages(next);
      }).catch(cause => { if (alive.current) setError(cause instanceof Error ? cause.message : 'Could not attach screenshots.'); })
        .finally(() => { pickingRef.current = false; if (alive.current) setPicking(false); });
    }} />
    {images.map((image, index) => <View key={image.id} style={{ gap: 8 }}>
      <Image source={{ uri: `data:${image.mediaType};base64,${image.dataBase64}` }} resizeMode="contain" accessibilityLabel={`Screenshot ${index + 1}`} style={{ width: '100%', height: 160 }} />
      <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme}>
        <TextInput placeholder={`Caption for screenshot ${index + 1}`} maxLength={500} editable={!busy && !picking} textStyle={{ color: COLORS[colorScheme].foreground }}
          onChangeText={caption => setImages(current => current.map(item => item.id === image.id ? { ...item, caption } : item))} />
      </Host>
      <Action title={`Remove screenshot ${index + 1}`} disabled={busy || picking} onPress={() => setImages(current => current.filter(item => item.id !== image.id))} />
    </View>)}
    {!!error && <Text selectable accessibilityRole="alert" style={{ color: COLORS[colorScheme].foreground }}>{error}</Text>}
    <Action title={busy ? 'Sending…' : 'Send for approval'} variant="filled" disabled={busy || picking} onPress={() => {
      if (pickingRef.current) return;
      if (!text.value.trim()) { setError('Write a prompt first.'); return; }
      if (submission.current.prompt !== text.value || submission.current.images !== images) submission.current = { id: uuidv7(), prompt: text.value, images };
      setError('');
      void send(submission.current.prompt, submission.current.id, images.map(({ id: _id, ...image }) => image)).catch(cause => { if (alive.current) setError(cause instanceof Error ? cause.message : 'Could not send.'); });
    }} />
  </View>;
}
function RequestScreenshots({ row, onReady }: { row: RepositoryRequest; onReady: (key: string) => void }) {
  const query = useRepositoryRequestImages(row), { colorScheme } = useColorScheme();
  const [error, setError] = useState(''), [expanded, setExpanded] = useState<number>();
  const loaded = useRef(new Set<number>()), failed = useRef(false);
  useEffect(() => { onReady(''); loaded.current.clear(); failed.current = false; }, [row.id, row.digest, query.dataUpdatedAt, onReady]);
  useEffect(() => { if (query.error) onReady(''); }, [query.error, onReady]);
  const colors = COLORS[colorScheme];
  return <View style={{ gap: 12 }}>
    <Text style={{ color: colors.foreground }}>{row.images?.length} screenshots</Text>
    {(query.error || error) ? <><Text selectable accessibilityRole="alert" style={{ color: colors.foreground }}>{query.error?.message || error}</Text>
      <Action title="Retry images" onPress={() => { setError(''); loaded.current.clear(); onReady(''); void query.refetch(); }} /></> : !query.data && <Text style={{ color: colors.mutedForeground }}>Loading screenshots…</Text>}
    {query.data?.map((image, index) => <View key={`${row.id}:${query.dataUpdatedAt}:${index}`} style={{ gap: 8 }}>
      <ScrollView nestedScrollEnabled style={{ maxHeight: expanded === index ? 500 : 220 }} scrollEnabled={expanded === index}>
      <ScrollView horizontal contentContainerStyle={expanded === index ? undefined : { width: '100%' }}>
        <Image source={{ uri: `data:${image.mediaType};base64,${image.dataBase64}` }} resizeMode="contain"
          accessibilityLabel={image.caption || image.name || `Screenshot ${index + 1}`} style={{ width: expanded === index ? 1200 : '100%', height: expanded === index ? 800 : 220 }}
          onLoad={() => { loaded.current.add(index); if (!failed.current && !query.error && loaded.current.size === query.data.length) { setError(''); onReady(`${row.id}:${row.digest}`); } }}
          onError={() => { failed.current = true; onReady(''); setError('A screenshot could not be opened. Ask the sender to attach it again.'); }} />
      </ScrollView>
      </ScrollView>
      <Text selectable style={{ color: colors.mutedForeground }}>{image.caption || image.name || `Screenshot ${index + 1}`}</Text>
      <Action title={expanded === index ? 'Fit screenshot' : 'Expand screenshot'} onPress={() => setExpanded(current => current === index ? undefined : index)} />
    </View>)}
  </View>;
}
function Person({ person }: { person: ParticipantIdentity }) {
  const router = useRouter(), { colorScheme } = useColorScheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`View ${person.name}’s profile`} disabled={!person.handle}
    onPress={() => { if (person.handle) router.push({ pathname: '/profile/[handle]', params: { handle: person.handle, userId: person.id } }); }}
    style={{ flexDirection: 'row', gap: 9, alignItems: 'center', minHeight: 48 }}>
    <RNMonogram {...person} size={30} /><Text style={{ fontSize: 17, fontFamily: 'DMSans_600SemiBold', flexShrink: 1, color: COLORS[colorScheme].foreground }}>{person.name}</Text>
  </Pressable>;
}
export default function RepositoryRequestsScreen() {
  const state = useRepositoryRequests(), { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme], insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ project?: string }>();
  const [tab, setTab] = useState<'inbox' | 'sent' | 'sharing'>(params.project ? 'sent' : 'inbox');
  const [selected, setSelected] = useState<string>(), [target, setTarget] = useState('');
  const [compose, setCompose] = useState(!!params.project), [destination, setDestination] = useState('');
  const [repo, setRepo] = useState(''), [project, setProject] = useState(params.project ?? '');
  const [expanded, setExpanded] = useState(false);
  const [fillsPreview, setFillsPreview] = useState(false);
  const [reviewedImages, setReviewedImages] = useState('');
  const body = { fontFamily: 'DMSans_400Regular', fontSize: 16, color: colors.foreground };
  const muted = { ...body, fontSize: 14, lineHeight: 21, color: colors.mutedForeground };
  const card = { padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.border, gap: 10 };
  const act = (input: Parameters<typeof state.act>[0]) => { void state.act(input).catch(() => {}); };
  const rows = state.data?.requests.filter(r => tab === 'sent' ? r.sender.id === state.accountId : r.recipient.id === state.accountId) ?? [];
  const detail = rows.find(r => r.id === selected);
  const imagesReady = !detail?.images?.length || (state.imageDeliveryReady && reviewedImages === `${detail.id}:${detail.digest}`);
  const choices = state.data?.destinations.filter(d => d.enabled && d.owner.id !== state.accountId && (!params.project || d.projectId === params.project)) ?? [];
  const actionFeedback = !!state.mutationError && <Text selectable accessibilityRole="alert" style={body}>{state.mutationError}</Text>;
  const pick = (id: string, title: string, picked: string, select: (id: string) => void) => <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: picked === id, disabled: state.busy }} disabled={state.busy}
    onPress={() => select(id)} style={{ ...card, minHeight: 48, borderColor: picked === id ? colors.foreground : colors.border }}>
    <Text style={body}>{picked === id ? '✓  ' : ''}{title}</Text></Pressable>;
  return <>
    <Stack.Screen options={{
      title: detail ? 'Review request' : compose ? 'New request' : 'Repository requests',
      headerBackButtonDisplayMode: 'minimal', headerLargeTitle: false, headerTransparent: false,
      headerShadowVisible: false, headerStyle: { backgroundColor: colors.background },
      headerTintColor: colors.foreground, headerTitleStyle: { fontFamily: NATIVE_FONTS.bold },
      contentStyle: { backgroundColor: colors.background },
      headerLeft: detail || compose ? () => <HeaderGlassButton systemImage="chevron.left" accessibilityLabel="Back to requests" disabled={state.busy}
        onPress={() => { state.clearMutationError(); setSelected(undefined); setCompose(false); }} /> : undefined,
      headerRight: () => !detail && !compose ? <HeaderGlassButton systemImage="plus" accessibilityLabel="New request" disabled={state.busy}
        onPress={() => { state.clearMutationError(); setCompose(true); setTab('sent'); }} /> : null,
    }} />
    <ScrollView contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={state.isRefetching} onRefresh={() => void state.refetch()} tintColor={colors.foreground} />}
      style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20, paddingBottom: insets.bottom + 32, width: '100%', maxWidth: 700, alignSelf: 'center' }}>
      {!detail && !compose && <>
        <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border }}>
          {(['inbox', 'sent', 'sharing'] as const).map(key => <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key, disabled: state.busy }} disabled={state.busy}
            onPress={() => { state.clearMutationError(); setTab(key); setSelected(undefined); setCompose(false); }}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 12, minHeight: 48,
              borderBottomWidth: 2, borderColor: tab === key ? colors.foreground : 'transparent' }}>
            <Text style={{ ...body, fontSize: 15, fontFamily: tab === key ? 'DMSans_600SemiBold' : body.fontFamily, color: tab === key ? colors.foreground : colors.mutedForeground }}>{key === 'inbox' ? 'Inbox' : key === 'sent' ? 'Sent' : 'Sharing'}</Text>
          </Pressable>)}
        </View>
        <Text style={muted}>{tab === 'inbox' ? 'Review teammates’ prompts before they run.' : tab === 'sent' ? 'Follow requests you’ve sent to teammates.' : 'Choose which repositories accept requests.'}</Text>
      </>}
      {state.isPending && <Text style={muted}>Loading requests…</Text>}
      {state.error && <Text selectable accessibilityRole="alert" style={body}>{state.error.message}</Text>}
      {state.error && <Action title="Try again" onPress={() => void state.refetch()} />}
      {compose ? <View style={{ gap: 14 }}>
        <Text style={body}>Choose a teammate’s repository</Text>
        {choices.map(d => pick(d.id, `${d.repoId}\n${d.owner.name} · ${d.projectName}`, destination, setDestination))}
        {!choices.length && <Text style={muted}>No shared repositories yet. A teammate can enable one in Sharing.</Text>}
        {!!destination && <PromptInput key={destination} busy={state.busy} send={async (prompt, id, images) => {
          await state.act({ body: { id, destinationId: destination, prompt, ...(images.length ? { images } : {}) } }); setCompose(false);
        }} />}
        <Text style={muted}>Your prompt and screenshots are sent together. The owner reviews them before anything runs. Their conversation and results stay private.</Text>
      </View> : tab === 'sharing' ? <View style={{ gap: 14 }}>
        <Text style={body}>Accept requests from a project</Text>
        {actionFeedback}
        {state.data?.destinations.filter(d => d.owner.id === state.accountId).map(d => <View key={d.id} style={card}>
          <Text style={body}>{d.repoId}</Text><Text style={muted}>{d.projectName} · {d.enabled ? 'Accepting requests' : 'Paused'}</Text>
          <Action title={d.enabled ? 'Pause sharing' : 'Enable sharing'} disabled={state.busy} onPress={() => act({ path: '/destinations', method: 'PUT', body: { id: d.id, projectId: d.projectId, repoId: d.repoId, computerId: d.computerId, enabled: !d.enabled } })} />
        </View>)}
        <Text style={muted}>Repository on your computer</Text>
        {state.repos.map(r => pick(r.id, r.id, repo, setRepo))}
        <Text style={muted}>Project</Text>{state.data?.projects.map(p => pick(p.id, p.name, project, setProject))}
        {!state.computerId && <Text style={muted}>Connect your paired computer to share its repositories.</Text>}
        <Action title="Enable requests" variant="filled" disabled={state.busy || !repo || !project || !state.computerId} onPress={() => act({ path: '/destinations', method: 'PUT', body: { id: uuidv7(), projectId: project, repoId: repo, computerId: state.computerId, enabled: true } })} />
      </View> : detail ? <View style={{ gap: 14 }}>
        <Person person={detail.sender} /><Text style={muted}>To {detail.recipient.name}’s agent · {detail.projectName}</Text>
        <Text style={{ ...body, fontSize: 20, fontFamily: 'DMSans_600SemiBold' }}>{detail.repoId}</Text>
        <Text style={muted}>{repositoryRequestStatus[detail.status]}</Text>
        <Text selectable numberOfLines={expanded ? undefined : 10} onTextLayout={event => { if (!expanded) setFillsPreview(event.nativeEvent.lines.length >= 10); }} style={{ ...body, lineHeight: 25 }}>{detail.prompt}</Text>
        {(fillsPreview || detail.prompt.length > 400 || detail.prompt.split('\n').length > 10) && <Action title={expanded ? 'Show less' : 'Read more'} onPress={() => setExpanded(!expanded)} />}
        {!!detail.images?.length && <RequestScreenshots key={`${detail.id}:${detail.digest}`} row={detail} onReady={setReviewedImages} />}
        {detail.recipient.id === state.accountId && detail.status === 'pending' && <>
          <Text style={body}>Choose a worktree</Text>{state.loadingTargets && <Text style={muted}>Loading worktrees…</Text>}
          {!!state.targetError && <Text style={body}>{state.targetError}</Text>}
          {state.targets.map(w => pick(w.id, `${w.title}\n${w.branch}`, target, setTarget))}
          {!state.loadingTargets && !state.targets.length && <Text style={muted}>Create or restore a worktree in Code, then refresh this list.</Text>}
          <Action title="Refresh worktrees" disabled={state.loadingTargets} onPress={() => void state.loadTargets(detail)} />
          <Text style={muted}>Approving queues this exact prompt. It waits for the current turn and respects Pause. Results stay private.</Text>
          {!!detail.images?.length && !state.imageDeliveryReady && <Text style={muted}>Update Lucidity on the paired computer to receive screenshots with this request.</Text>}
          {actionFeedback}
          <Action title={state.busy ? 'Saving…' : 'Approve & queue'} variant="filled" disabled={state.busy || !state.deliveryReady || !imagesReady || detail.computerId !== state.computerId || !state.targets.some(w => w.id === target)} onPress={() => {
            const selection = state.targets.find(w => w.id === target); if (selection && imagesReady) act({ path: `/${detail.id}/approve`, body: { digest: detail.digest, ...(detail.images?.length ? { imageProtocol: 1 } : {}), target: selection.target } });
          }} /><Action title="Decline" disabled={state.busy} onPress={() => act({ path: `/${detail.id}/close` })} />
        </>}
        {!(detail.recipient.id === state.accountId && detail.status === 'pending') && actionFeedback}
        {detail.sender.id === state.accountId && ['pending', 'approved'].includes(detail.status) && <Action title="Cancel request" disabled={state.busy} onPress={() => act({ path: `/${detail.id}/close` })} />}
        {detail.recipient.id === state.accountId && detail.status === 'approved' && <Action title="Withdraw approval" disabled={state.busy} onPress={() => act({ path: `/${detail.id}/close` })} />}
        {detail.status === 'delivered' && <Text style={muted}>Delivered means it entered the agent’s conversation. It does not mean the work is complete.</Text>}
      </View> : <View style={{ gap: 12 }}>
        {!!state.data && !state.isPending && !state.error && !rows.length && <View style={{ paddingVertical: 20, gap: 8 }}>
          <Text style={{ ...body, fontSize: 18, fontFamily: 'DMSans_600SemiBold' }}>{tab === 'inbox' ? 'No requests yet' : 'Nothing sent yet'}</Text>
          <Text style={muted}>{tab === 'inbox' ? 'Shared repository requests from teammates will appear here.' : 'Tap + to send a prompt to a teammate’s shared repository.'}</Text>
          {tab === 'inbox' && <Pressable accessibilityRole="button" disabled={state.busy} accessibilityState={{ disabled: state.busy }}
            onPress={() => { state.clearMutationError(); setTab('sharing'); }} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ ...body, fontSize: 14, fontFamily: 'DMSans_600SemiBold' }}>Manage sharing</Text>
          </Pressable>}
        </View>}
        {rows.map(row => <Pressable accessibilityRole="button" key={row.id} style={card} onPress={() => { state.clearMutationError(); setSelected(row.id); setTarget(''); setExpanded(false); setFillsPreview(false); if (row.recipient.id === state.accountId && row.status === 'pending') void state.loadTargets(row); }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}><RNMonogram {...(tab === 'inbox' ? row.sender : row.recipient)} size={30} /><Text style={{ ...body, flex: 1 }}>{tab === 'inbox' ? row.sender.name : row.recipient.name}</Text></View>
          <Text style={muted}>{row.repoId} · {repositoryRequestStatus[row.status]}</Text><Text numberOfLines={2} style={body}>{row.prompt}</Text>
          {!!row.images?.length && <Text style={muted}>{row.images.length} screenshots attached</Text>}
        </Pressable>)}
        {!!rows.length && <Text style={muted}>Active requests and recent history, up to 200 requests. Completed history is shown for 30 days.</Text>}
      </View>}
    </ScrollView>
  </>;
}
