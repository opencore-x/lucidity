import * as React from 'react';
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useProjectCapture } from '@/hooks/useProjectCapture';
import { useComputerAvailability } from '@/stores/computerStore';
import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { projectCaptureStatus } from '@/lib/project-capture-status';
import type { ProjectCapture } from '@/lib/project-capture';

/** RN content inside the native List's RNHostView; identical actions on both platforms. */
export function ProjectCaptureStatus() {
  const { requests, error } = useProjectCapture();
  const done = requests.filter((request) => request.state === 'done').slice(-3);
  const visible = requests.filter((request) => request.state !== 'done').concat(done);
  return (
    <View style={{ gap: 16 }}>
      {error ? (
        <Text selectable style={{ color: '#FF453A' }}>
          {error}
        </Text>
      ) : null}
      {visible.map((request) => (
        <CaptureRow key={request.id} request={request} />
      ))}
    </View>
  );
}

function CaptureRow({ request }: { request: ProjectCapture }) {
  const { queue } = useProjectCapture();
  const network = useApiNetworkStore((state) => state.status);
  const ask = useComputerAvailability('ask');
  const plan = useComputerAvailability('project-plan');
  const availability = ask.canSend ? plan : ask;
  const { colorScheme } = useColorScheme();
  const color = COLORS[colorScheme === 'dark' ? 'dark' : 'light'].foreground;
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(request.text);
  const status = projectCaptureStatus(request, network, availability);
  const attempt = (work: Promise<unknown> | undefined) => {
    void work?.catch((error) => Alert.alert('Project request', error.message));
  };
  const action = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
      <Text style={{ color: '#0A84FF', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        {status.spinning ? <ActivityIndicator accessibilityLabel={status.title} /> : null}
        <Text selectable style={{ color, fontSize: 15, fontWeight: '600', flex: 1 }}>
          {status.title}
        </Text>
      </View>
      {status.detail ? (
        <Text selectable style={{ color, fontSize: 13 }}>
          {status.detail}
        </Text>
      ) : null}
      {request.state !== 'done' && !editing ? (
        <Text selectable numberOfLines={3} style={{ color, opacity: 0.65, fontSize: 13 }}>
          {request.text}
        </Text>
      ) : null}
      {editing ? (
        <TextInput
          value={draft}
          onChangeText={setDraft}
          multiline
          autoFocus
          maxLength={8000}
          accessibilityLabel="Edit project request"
          style={{
            color,
            fontSize: 16,
            padding: 8,
            minHeight: 88,
            borderColor: '#8E8E93',
            borderWidth: 1,
            borderRadius: 8,
          }}
        />
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {editing ? (
          action('Submit', () => {
            void queue
              ?.retry(request.id, draft)
              .then(() => setEditing(false))
              .catch((error) => Alert.alert('Project request', error.message));
          })
        ) : request.state === 'needs_input' || request.state === 'failed' ? (
          <>
            {action('Edit request', () => {
              setDraft(request.text);
              setEditing(true);
            })}
            {request.state === 'failed'
              ? action('Retry', () => attempt(queue?.retry(request.id)))
              : null}
          </>
        ) : request.state === 'done' ? (
          action('Open project', () => router.push(`/project/${request.id}`))
        ) : null}
        {!request.plan &&
        !availability.canSend &&
        !['network', 'checking', 'offline'].includes(availability.state)
          ? action('Connection settings', () => router.push('/lucid-daemon'))
          : null}
        {request.state !== 'saving'
          ? action(request.state === 'done' ? 'Dismiss' : 'Remove request', () =>
              attempt(queue?.remove(request.id))
            )
          : null}
      </View>
    </View>
  );
}
