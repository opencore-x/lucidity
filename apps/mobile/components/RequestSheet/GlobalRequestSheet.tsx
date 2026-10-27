import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { Alert } from 'react-native';
import {
  Host,
  BottomSheet,
  Group,
  VStack,
  HStack,
  Spacer,
  Button,
  Image,
  Text,
  List,
  Section,
  Picker,
  DatePicker,
  Toggle,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  presentationDetents,
  presentationDragIndicator,
  buttonStyle,
  glassEffect,
  font,
  listStyle,
  scrollDismissesKeyboard,
  foregroundStyle,
  contentShape,
  shapes,
  labelsHidden,
  pickerStyle,
  datePickerStyle,
  tag,
  disabled,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { EditableField } from '@/components/native/EditableField';
import { useRequestSheetStore } from '@/stores/requestSheetStore';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { parseRequest } from '@/lib/procurement/parseRequest';
import { useCreateRequest, useRequests, useUpdateRequest } from '@/hooks/useRequests';
import { useProjects } from '@/hooks/useProjects';
import { RequestAssigneeMenu } from './request-assignee-menu';
import { REQUEST_STATUS_LABELS } from '@lucidity/shared';
import type { CreateRequest } from '@lucidity/shared';

const MUTED = '#8E8E93';
const ICON_BLUE = '#0A84FF';
/** Picker tag for "no project", since Picker selections are strings. */
const NO_PROJECT = '__none__';

/**
 * The procurement card.
 *
 * Everything about raising a request goes through here, and that is the design
 * rather than a convenience: the card IS the confirmation step. Lucid can open it
 * prefilled from speech, and the person still sees every field and taps send —
 * which is what makes dictation survivable given our on-device STT runs around
 * 20% word error on jargon. "K32C" landing wrong in a visible field costs one tap;
 * the same mistake in a silent create files someone's order against the wrong job
 * and nobody finds out for a week.
 *
 * Fields are what, how many, which project it's for, when it's needed, and whether
 * it's private. Everything else a ticket has — who's doing it, what state it's in,
 * the comment thread — belongs to the task underneath and is edited on the ticket
 * itself rather than at intake.
 */
export function GlobalRequestSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const isPresented = useRequestSheetStore((s) => s.isPresented);
  const organizationId = useRequestSheetStore((s) => s.organizationId);
  const existing = useRequestSheetStore((s) => s.request);
  const draft = useRequestSheetStore((s) => s.draft);
  const close = useRequestSheetStore((s) => s.close);
  const onDismissed = useRequestSheetStore((s) => s.onDismissed);

  const { data: allProjects = [] } = useProjects();
  const createRequest = useCreateRequest(organizationId ?? undefined);
  const updateRequest = useUpdateRequest(organizationId ?? undefined);
  const { data: requests } = useRequests(isPresented ? (organizationId ?? undefined) : undefined);
  // Keep the assignment live without resetting unsaved form fields from the opening snapshot.
  const currentRequest = requests?.find((request) => request.id === existing?.id) ?? existing;

  // Only projects in this org can be the "for" — the server refuses anything else,
  // and offering a choice that will be rejected is worse than not offering it.
  const orgProjects = React.useMemo(
    () => allProjects.filter((p) => p.organizationId === organizationId && !p.isArchived),
    [allProjects, organizationId]
  );

  const [title, setTitle] = React.useState('');
  const [quantity, setQuantity] = React.useState('');
  const [forProjectId, setForProjectId] = React.useState<string>(NO_PROJECT);
  const [neededBy, setNeededBy] = React.useState<Date | null>(null);
  const [notes, setNotes] = React.useState('');
  const [isPrivate, setIsPrivate] = React.useState(false);

  // Reset when the card opens, from the draft Lucid heard or from the request being
  // edited. Keyed on presentation rather than on mount, since the sheet stays
  // mounted at the root.
  React.useEffect(() => {
    if (!isPresented) return;
    if (existing) {
      setTitle(existing.task.title);
      setQuantity(existing.quantity != null ? String(existing.quantity) : '');
      setForProjectId(existing.forProjectId ?? NO_PROJECT);
      setNeededBy(existing.task.dueDate ? new Date(existing.task.dueDate) : null);
      setNotes(existing.notes ?? '');
      setIsPrivate(existing.isPrivate);
    } else {
      setTitle(draft?.title ?? '');
      setQuantity(draft?.quantity != null ? String(draft.quantity) : '');
      setForProjectId(draft?.forProjectId ?? NO_PROJECT);
      setNeededBy(draft?.neededBy ?? null);
      setNotes(draft?.notes ?? '');
      setIsPrivate(false);
    }
  }, [isPresented, existing, draft]);

  const trimmedTitle = title.trim();
  const canSend = trimmedTitle.length > 0 && !!organizationId;
  const parsedQuantity = quantity.trim() ? Number(quantity.trim()) : null;
  const quantityValid =
    parsedQuantity === null || (Number.isInteger(parsedQuantity) && parsedQuantity > 0);

  /**
   * Dictation fills the card rather than one field.
   *
   * "4 LED bulbs for K32C by Friday" sets quantity, project and needed-by as well as
   * what's being asked for — `parseRequest` does that locally, so it works with the
   * daemon asleep and on a phone with no signal to spare.
   *
   * Only merged into EMPTY fields. Someone who typed a quantity and then dictated the
   * rest has said something deliberate, and overwriting it would make the mic feel
   * like it undoes your work.
   */
  const applySpoken = React.useCallback(
    (spoken: string) => {
      const parsed = parseRequest(
        spoken,
        orgProjects.map((p) => ({ id: p.id, name: p.name, key: p.key }))
      );
      if (parsed.title) setTitle((t) => (t.trim() ? `${t} ${parsed.title}` : parsed.title));
      if (parsed.quantity != null) setQuantity((q) => (q.trim() ? q : String(parsed.quantity)));
      if (parsed.forProjectId) {
        setForProjectId((cur) => (cur === NO_PROJECT ? parsed.forProjectId! : cur));
      }
      if (parsed.neededBy) setNeededBy((cur) => cur ?? parsed.neededBy);
    },
    [orgProjects]
  );

  const voice = useVoiceInput({
    enabled: isPresented && !existing,
    onFinal: applySpoken,
  });

  // `opening` and `stopping` count as busy: the mic isn't capturing during either,
  // and a button that looks idle while the engine is still tearing down invites a
  // second tap that starts a capture nobody asked for.
  const listening = voice.recording || voice.opening || voice.stopping;

  const toggleDictation = React.useCallback(() => {
    if (voice.open) voice.toggle();
    else voice.openSession();
  }, [voice]);

  const handleSend = React.useCallback(() => {
    if (!organizationId || !trimmedTitle) return;
    if (!quantityValid) {
      Alert.alert('How many?', 'A quantity is a whole number above zero, or leave it blank.');
      return;
    }

    const payload = {
      quantity: parsedQuantity,
      forProjectId: forProjectId === NO_PROJECT ? null : forProjectId,
      dueDate: neededBy,
      notes: notes.trim() || null,
      isPrivate,
    };

    if (existing) {
      updateRequest.mutate(
        { id: existing.id, data: { title: trimmedTitle, ...payload } },
        {
          onSuccess: () => close(),
          onError: (e: unknown) =>
            Alert.alert('Could not save it', (e as Error)?.message ?? 'Something went wrong'),
        }
      );
      return;
    }

    createRequest.mutate(
      { organizationId, title: trimmedTitle, kind: 'procurement', ...payload } as CreateRequest,
      {
        onSuccess: () => close(),
        onError: (e: unknown) =>
          Alert.alert('Could not raise it', (e as Error)?.message ?? 'Something went wrong'),
      }
    );
  }, [
    organizationId,
    trimmedTitle,
    quantityValid,
    parsedQuantity,
    forProjectId,
    neededBy,
    notes,
    isPrivate,
    existing,
    createRequest,
    updateRequest,
    close,
  ]);

  const circleGlass = [
    buttonStyle('plain'),
    frame({ width: 40, height: 40 }),
    glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
  ];
  const circleBlue = [
    buttonStyle('plain'),
    frame({ width: 40, height: 40 }),
    glassEffect({
      glass: { variant: 'regular', interactive: true, tint: ICON_BLUE },
      shape: 'circle',
    }),
  ];

  const pending = createRequest.isPending || updateRequest.isPending;

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(presented) => {
          if (!presented) close();
        }}
        onDismiss={onDismissed}>
        <Group
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
            padding({ top: 28, leading: 8, trailing: 8 }),
            presentationDetents(['medium', 'large']),
            presentationDragIndicator('visible'),
          ]}>
          <VStack spacing={12}>
            <HStack spacing={8} modifiers={[padding({ horizontal: 6 })]}>
              <Text modifiers={[font({ size: 17, weight: 'semibold' })]}>
                {existing ? (existing.identifier ?? 'Request') : 'New request'}
              </Text>
              <Spacer />
              {/* Say the whole request instead of filling five fields with a keyboard
                  in a warehouse. What it hears lands in the fields, visibly, and
                  nothing is created until Send — the card IS the confirmation step,
                  which is what makes a ~20% jargon error rate survivable here. */}
              {!existing ? (
                <Button onPress={toggleDictation} modifiers={circleGlass}>
                  <Image
                    systemName={listening ? 'waveform' : 'mic.fill'}
                    size={17}
                    color={listening ? '#FF3B30' : undefined}
                  />
                </Button>
              ) : null}
              <Button onPress={close} modifiers={circleGlass}>
                <Image systemName="xmark" size={18} />
              </Button>
              {/* Send is the commitment, and it is always a deliberate tap — Lucid
                  can fill every field above but never presses this. */}
              <Button
                onPress={handleSend}
                modifiers={[...circleBlue, disabled(!canSend || pending)]}>
                <Image systemName="paperplane.fill" size={17} color="#FFFFFF" />
              </Button>
            </HStack>

            <List modifiers={[listStyle('insetGrouped'), scrollDismissesKeyboard('interactively')]}>
              <Section
                title="What"
                footer={
                  <Text>
                    {existing
                      ? 'Everyone in the organization can see this unless it is marked private.'
                      : 'This becomes a ticket with its own number, so it can be chased.'}
                  </Text>
                }>
                <EditableField
                  key={`req-title-${existing?.id ?? 'new'}`}
                  value={title}
                  onCommit={setTitle}
                  placeholder="LED bulb, 40W"
                  allowEmpty
                />
                <HStack spacing={12}>
                  <Image
                    systemName="number"
                    size={15}
                    color={MUTED}
                    modifiers={[frame({ width: 22, alignment: 'center' })]}
                  />
                  <Text>How many</Text>
                  <Spacer />
                  <EditableField
                    key={`req-qty-${existing?.id ?? 'new'}`}
                    value={quantity}
                    onCommit={setQuantity}
                    placeholder="Any"
                    allowEmpty
                    modifiers={[frame({ width: 90 })]}
                  />
                </HStack>
              </Section>

              <Section
                title="For"
                footer={
                  <Text>
                    Which job this is for, so the cost lands somewhere. Leave it off for anything
                    that is just for the office.
                  </Text>
                }>
                <HStack spacing={12}>
                  <Image
                    systemName="folder"
                    size={15}
                    color={MUTED}
                    modifiers={[frame({ width: 22, alignment: 'center' })]}
                  />
                  <Text>Project</Text>
                  <Spacer />
                  <Picker
                    selection={forProjectId}
                    onSelectionChange={(v) => setForProjectId(String(v))}
                    modifiers={[pickerStyle('menu'), labelsHidden()]}>
                    <Text modifiers={[tag(NO_PROJECT)]}>None</Text>
                    {orgProjects.map((p) => (
                      <Text key={p.id} modifiers={[tag(p.id)]}>
                        {p.name}
                      </Text>
                    ))}
                  </Picker>
                </HStack>
              </Section>

              <Section title="When">
                <HStack spacing={12}>
                  <Image
                    systemName="calendar"
                    size={15}
                    color={MUTED}
                    modifiers={[frame({ width: 22, alignment: 'center' })]}
                  />
                  <Text>Needed by</Text>
                  <Spacer />
                  {neededBy ? (
                    <DatePicker
                      selection={neededBy}
                      displayedComponents={['date']}
                      onDateChange={(d) => setNeededBy(d)}
                      modifiers={[datePickerStyle('compact'), labelsHidden()]}
                    />
                  ) : (
                    <Button
                      onPress={() => setNeededBy(new Date())}
                      modifiers={[buttonStyle('plain')]}>
                      <Text modifiers={[foregroundStyle(ICON_BLUE)]}>Add a date</Text>
                    </Button>
                  )}
                  {neededBy ? (
                    <Button
                      onPress={() => setNeededBy(null)}
                      modifiers={[buttonStyle('plain'), contentShape(shapes.rectangle())]}>
                      <Image systemName="xmark.circle.fill" size={16} color={MUTED} />
                    </Button>
                  ) : null}
                </HStack>
              </Section>

              <Section
                title="Anything else"
                footer={
                  <Text>
                    Private hides it from the rest of the organization. Whoever ends up buying it
                    can still see it.
                  </Text>
                }>
                <EditableField
                  key={`req-notes-${existing?.id ?? 'new'}`}
                  value={notes}
                  onCommit={setNotes}
                  placeholder="A link, a part number, where it goes…"
                  allowEmpty
                  multiline
                />
                <Toggle
                  label="Private"
                  isOn={isPrivate}
                  onIsOnChange={setIsPrivate}
                  systemImage="lock"
                />
              </Section>

              {currentRequest ? (
                <Section title="Where it is">
                  <HStack spacing={12}>
                    <Image
                      systemName="person"
                      size={15}
                      color={MUTED}
                      modifiers={[frame({ width: 22, alignment: 'center' })]}
                    />
                    <Text>Assignee</Text>
                    <Spacer />
                    <RequestAssigneeMenu request={currentRequest} />
                  </HStack>
                  <Text modifiers={[foregroundStyle(MUTED)]}>
                    {REQUEST_STATUS_LABELS[
                      (currentRequest.task.status ??
                        'pending') as keyof typeof REQUEST_STATUS_LABELS
                    ] ?? 'Raised'}
                  </Text>
                </Section>
              ) : null}
            {existing && <Section><Button label="Report request" onPress={() => { close(); openContentReport('task', existing.taskId); }} /></Section>}
            </List>
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}
