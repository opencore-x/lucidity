import * as React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
// Known exception: this menu has no Android version yet and draws through `shims/swift-ui`.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import { Menu, Button as MenuButton } from '@expo/ui/swift-ui';
import { REQUEST_STATUS_LABELS, type RequestWithTask } from '@lucidity/shared';
import { useRequestSheetStore, type RequestDraft } from '@/stores/requestSheetStore';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import { FONTS } from '@/lib/fonts';
import { disabled, frame } from '@/lib/ui/modifiers';
import { useProjects } from '@/hooks/useProjects';
import { useCreateRequest, useRequests, useUpdateRequest } from '@/hooks/useRequests';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { parseRequest } from '@/lib/procurement/parseRequest';
import { openContentReport } from '@/lib/reportContent';
import { RequestAssigneeMenu } from './request-assignee-menu';

export function GlobalRequestSheet() {
  const state = useRequestSheetStore();
  if (!state.isPresented || !state.organizationId) return null;
  return (
    <RequestForm
      key={`${state.organizationId}:${state.request?.id ?? 'new'}`}
      organizationId={state.organizationId}
      existing={state.request}
      draft={state.draft}
    />
  );
}

function RequestForm({
  organizationId,
  existing,
  draft,
}: {
  organizationId: string;
  existing: RequestWithTask | null;
  draft: RequestDraft | null;
}) {
  const { colorScheme } = useColorScheme();
  const colors = SURFACES[colorScheme];
  const insets = useSafeAreaInsets();
  const projects = useProjects();
  const orgProjects = (projects.data ?? []).filter(
    (project) => project.organizationId === organizationId && !project.isArchived,
  );
  const create = useCreateRequest(organizationId);
  const update = useUpdateRequest(organizationId);
  const requests = useRequests(existing ? organizationId : undefined);
  const current = requests.data?.find((request) => request.id === existing?.id) ?? existing;
  const [title, setTitle] = React.useState(existing?.task.title ?? draft?.title ?? '');
  const [quantity, setQuantity] = React.useState(
    String(existing?.quantity ?? draft?.quantity ?? ''),
  );
  const [projectId, setProjectId] = React.useState<string | null>(
    existing?.forProjectId ?? draft?.forProjectId ?? null,
  );
  const [neededBy, setNeededBy] = React.useState<Date | null>(
    existing?.task.dueDate ? new Date(existing.task.dueDate) : (draft?.neededBy ?? null),
  );
  const [notes, setNotes] = React.useState(existing?.notes ?? draft?.notes ?? '');
  const [isPrivate, setPrivate] = React.useState(existing?.isPrivate ?? false);
  const [error, setError] = React.useState<string | null>(null);
  const saving = React.useRef(false);
  const pending = create.isPending || update.isPending;
  const close = () => {
    if (saving.current) return;
    useRequestSheetStore.getState().close();
    useRequestSheetStore.getState().onDismissed();
  };
  const voice = useVoiceInput({
    enabled: !existing && !pending,
    onFinal: (spoken) => {
      const parsed = parseRequest(
        spoken,
        orgProjects.map(({ id, name, key }) => ({ id, name, key })),
      );
      if (parsed.title)
        setTitle((value) => (value.trim() ? `${value} ${parsed.title}` : parsed.title));
      if (parsed.quantity != null)
        setQuantity((value) => (value.trim() ? value : String(parsed.quantity)));
      if (parsed.forProjectId) setProjectId((value) => value ?? parsed.forProjectId!);
      if (parsed.neededBy) setNeededBy((value) => value ?? parsed.neededBy!);
    },
  });
  const listening = voice.recording || voice.opening || voice.stopping;
  const save = async () => {
    if (saving.current || !title.trim()) return;
    const count = quantity.trim() ? Number(quantity) : null;
    if (count !== null && (!Number.isInteger(count) || count <= 0)) {
      setError('A quantity is a whole number above zero, or leave it blank.');
      return;
    }
    saving.current = true;
    setError(null);
    const data = {
      title: title.trim(),
      quantity: count,
      forProjectId: projectId,
      dueDate: neededBy,
      notes: notes.trim() || null,
      isPrivate,
    };
    try {
      if (existing) await update.mutateAsync({ id: existing.id, data });
      else await create.mutateAsync({ organizationId, kind: 'procurement', ...data });
      saving.current = false;
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.');
    } finally {
      saving.current = false;
    }
  };
  const textStyle = { color: colors.foreground, fontFamily: FONTS.regular, fontSize: 16 };
  const inputStyle = {
    ...textStyle,
    backgroundColor: colors.card,
    borderRadius: 10,
    padding: 12,
    minHeight: 48,
  };
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{
            padding: 24,
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 24,
            gap: 12,
          }}
          keyboardShouldPersistTaps="handled">
          <Text style={{ ...textStyle, fontSize: 24, fontFamily: FONTS.semibold }}>
            {existing?.identifier ?? (existing ? 'Request' : 'New request')}
          </Text>
          <Text style={textStyle}>What</Text>
          <TextInput
            accessibilityLabel="Request title"
            value={title}
            onChangeText={setTitle}
            placeholder="LED bulb, 40W"
            placeholderTextColor={colors.muted}
            style={inputStyle}
            editable={!pending}
          />
          {!existing && (
            <RequestAction
              label={listening ? 'Stop dictation' : 'Dictate request'}
              onPress={() => {
                if (voice.open) voice.toggle();
                else voice.openSession();
              }}
              disabled={pending}
            />
          )}
          {!existing && voice.error ? (
            <Text accessibilityRole="alert" style={textStyle}>
              {voice.error}
            </Text>
          ) : null}
          <Text style={textStyle}>How many</Text>
          <TextInput
            accessibilityLabel="Quantity"
            value={quantity}
            onChangeText={setQuantity}
            placeholder="Any"
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            style={inputStyle}
            editable={!pending}
          />
          <Text style={textStyle}>For</Text>
          <Menu
            modifiers={[frame({ minHeight: 48 }), disabled(pending)]}
            label={`Project: ${orgProjects.find((project) => project.id === projectId)?.name ?? (projectId ? 'Selected project' : 'None')}`}>
            <MenuButton
              label="None"
              onPress={() => {
                if (!pending) setProjectId(null);
              }}
            />
            {orgProjects.map((project) => (
              <MenuButton
                key={project.id}
                label={project.name}
                onPress={() => {
                  if (!pending) setProjectId(project.id);
                }}
              />
            ))}
          </Menu>
          {projects.isError ? (
            <RequestAction
              label="Could not load projects. Retry"
              onPress={() => void projects.refetch()}
            />
          ) : projects.isPending ? (
            <Text style={textStyle}>Loading projects…</Text>
          ) : null}
          <Text style={textStyle}>Needed by</Text>
          <RequestAction
            label={neededBy ? neededBy.toLocaleDateString() : 'Add a date'}
            onPress={() =>
              DateTimePickerAndroid.open({
                value: neededBy ?? new Date(),
                mode: 'date',
                onChange: (event, date) => {
                  if (event.type === 'set' && date) setNeededBy(date);
                },
              })
            }
            disabled={pending}
          />
          {neededBy && (
            <RequestAction
              label="Clear date"
              onPress={() => setNeededBy(null)}
              disabled={pending}
            />
          )}
          <Text style={textStyle}>Anything else</Text>
          <TextInput
            accessibilityLabel="Request notes"
            value={notes}
            onChangeText={setNotes}
            placeholder="A link, a part number, where it goes…"
            placeholderTextColor={colors.muted}
            multiline
            style={[inputStyle, { minHeight: 100, textAlignVertical: 'top' }]}
            editable={!pending}
          />
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={textStyle}>Private</Text>
            <Switch
              accessibilityLabel="Private request"
              value={isPrivate}
              onValueChange={setPrivate}
              disabled={pending}
            />
          </View>
          <Text style={{ ...textStyle, color: colors.muted }}>
            Private hides it from the rest of the organization. Whoever ends up buying it can still
            see it.
          </Text>
          {current && (
            <>
              <RequestAssigneeMenu request={current} />
              <Text style={textStyle}>
                {REQUEST_STATUS_LABELS[current.task.status as keyof typeof REQUEST_STATUS_LABELS] ??
                  'Raised'}
              </Text>
            </>
          )}
          {error && (
            <Text
              accessibilityRole="alert"
              style={{ ...textStyle, color: colorScheme === 'dark' ? '#FFB4A9' : '#B3261E' }}>
              {error}
            </Text>
          )}
          <RequestAction
            label={pending ? 'Saving…' : existing ? 'Save request' : 'Send request'}
            onPress={() => void save()}
            disabled={pending || !title.trim() || listening}
          />
          <RequestAction label="Cancel" onPress={close} disabled={pending} />
          {existing && (
            <RequestAction
              label="Report request"
              onPress={() => {
                close();
                openContentReport('task', existing.taskId);
              }}
              disabled={pending}
            />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function RequestAction({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 48, justifyContent: 'center', padding: 12, opacity: disabled ? 0.5 : 1 }}>
      <Text
        style={{ color: SURFACES[colorScheme].foreground, fontFamily: FONTS.medium, fontSize: 16 }}>
        {label}
      </Text>
    </Pressable>
  );
}
