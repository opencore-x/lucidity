import { Alert } from 'react-native';
import { Button, HStack, Image, Menu, Text } from '@expo/ui/swift-ui';
import type { RequestWithTask } from '@lucidity/shared';
import { Monogram } from '@/components/native/Monogram';
import { useAssigneeOptions } from '@/hooks/useAssignees';
import { useProject } from '@/hooks/useProjects';
import { useUpdateRequest } from '@/hooks/useRequests';
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
} from '@/lib/ui/modifiers';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';

/** Uses the shared Menu implementation on Android as well as native SwiftUI on iOS. */
export function RequestAssigneeMenu({
  request,
  compact = false,
}: {
  request: RequestWithTask;
  compact?: boolean;
}) {
  // Assignees belong to the underlying Procurement project, not the project the
  // purchase is FOR. The latter is only a cost/job label on the request.
  const project = useProject(request.task.projectId ?? '');
  const people = useAssigneeOptions(project.data);
  const update = useUpdateRequest(request.organizationId);
  const assignee = request.task.assignee;
  const selectedId = request.task.assigneeId;
  const selectedName =
    assignee?.name ??
    people.assignees.find((person) => person.id === selectedId)?.name ??
    (selectedId ? 'Assigned' : 'Unassigned');

  const assign = (assigneeId: string | null) => {
    if (update.isPending || assigneeId === selectedId) return;
    // Sending unchanged title/notes would reject an otherwise valid assignment
    // by a teammate: request content is editable only by its creator or an admin.
    update.mutate(
      { id: request.id, data: { assigneeId } },
      { onError: (error) => Alert.alert('Could not assign request', error.message) }
    );
  };

  const failed = project.isError || people.isError;
  const loading = project.isPending || people.isLoading;

  return (
    <Menu
      modifiers={[
        buttonStyle('plain'),
        disabled(update.isPending),
        accessibilityLabel(
          `Assignee for ${request.identifier ?? request.task.title}: ${selectedName}`
        ),
      ]}
      label={
        <HStack
          spacing={5}
          modifiers={[
            frame({ minHeight: 44 }),
            fixedSize({ horizontal: compact, vertical: false }),
          ]}>
          {compact && assignee && !update.isPending ? (
            <Monogram
              name={assignee.name}
              handle={assignee.handle}
              avatarUrl={assignee.avatarUrl}
              size={26}
            />
          ) : (
            <Text
              modifiers={[font({ size: compact ? 13 : 16 }), foregroundStyle(BLUE), lineLimit(1)]}>
              {update.isPending ? 'Saving…' : selectedName}
            </Text>
          )}
          <Image systemName="chevron.up.chevron.down" size={11} color={MUTED} />
        </HStack>
      }>
      <Button
        label="Unassigned"
        systemImage={selectedId == null ? 'checkmark' : undefined}
        onPress={() => assign(null)}
      />
      {failed ? (
        <Button
          label="Could not load people — Retry"
          systemImage="arrow.clockwise"
          onPress={() => {
            void project.refetch();
            void people.refetch();
          }}
        />
      ) : loading ? (
        <Button label="Loading people…" modifiers={[disabled(true)]} />
      ) : (
        people.assignees.map((person) => (
          <Button
            key={person.id}
            label={person.name}
            systemImage={person.id === selectedId ? 'checkmark' : undefined}
            onPress={() => assign(person.id)}
          />
        ))
      )}
    </Menu>
  );
}
