import * as React from 'react';
import {
  Button,
  DatePicker,
  Divider,
  HStack,
  Image,
  Popover,
  ScrollView,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import type { QuickAddDateToken, QuickAddProject, QuickAddProjectToken } from '@lucidity/shared/quick-add';
import {
  background,
  buttonStyle,
  contentShape,
  datePickerStyle,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  padding,
  shapes,
} from '@/lib/ui/modifiers';
import type { QuickAdd } from '@/hooks/useQuickAdd';
import { calendarOf, clockOf, dateChipLabel, localDue } from '@/lib/quickAdd';

const ACCENT = '#0A84FF';
const ACCENT_FILL = '#0A84FF26';
const MUTED = '#8E8E93';
const MUTED_FILL = '#8E8E9326';
/** A time picked for a date that had none. Morning, the most common first guess. */
const DEFAULT_TIME = { hour: 9, minute: 0 };

type Props = {
  quickAdd: QuickAdd;
  scheme: 'light' | 'dark';
  /** Replace the field's text, used when a `#` suggestion is chosen. */
  onComplete: (project: QuickAddProject) => void;
  /** A popover takes focus from the field; the composer must not read that as "abandon". */
  onPickerChange: (open: boolean) => void;
};

/**
 * The composer's recognised dates and projects as tappable chips (Lucidity #459). The SwiftUI
 * field only holds a plain string, so what was recognised is shown here rather than coloured
 * inside the text. Tapping a chip opens a popover to pick another value or keep the words.
 */
export function QuickAddBar({ quickAdd, scheme, onComplete, onPickerChange }: Props) {
  const { tokens, suggestions } = quickAdd;
  if (!tokens.length && !suggestions) return null;
  const text = scheme === 'dark' ? '#FFFFFF' : '#000000';
  return (
    <ScrollView axes="horizontal" showsIndicators={false} modifiers={[frame({ maxWidth: Infinity })]}>
      <HStack spacing={8}>
        {/* Keyed by kind, not by the words: editing a chip rewrites them, and a remount would
            close its popover mid-pick. There is at most one of each. */}
        {tokens.map((token) =>
          token.kind === 'date' ? (
            <DateChip key={token.kind} token={token} quickAdd={quickAdd} onPickerChange={onPickerChange} />
          ) : (
            <ProjectChip key={token.kind} token={token} quickAdd={quickAdd} text={text} onPickerChange={onPickerChange} />
          )
        )}
        {suggestions?.projects.map((project) => (
          <Button key={project.id} onPress={() => onComplete(project)} modifiers={[buttonStyle('plain')]}>
            <ChipLabel icon="number" label={project.name} color={text} fill={MUTED_FILL} />
          </Button>
        ))}
      </HStack>
    </ScrollView>
  );
}

function ChipLabel({ icon, label, color, fill }: {
  icon: 'calendar' | 'folder' | 'number';
  label: string;
  color: string;
  fill: string;
}) {
  return (
    <HStack
      spacing={4}
      modifiers={[
        padding({ horizontal: 10, vertical: 6 }),
        background(fill, shapes.capsule()),
        contentShape(shapes.capsule()),
      ]}>
      <Image systemName={icon} size={13} color={color} />
      <Text modifiers={[font({ size: 14, weight: 'medium' }), foregroundStyle(color)]}>{label}</Text>
    </HStack>
  );
}

function usePicker(onPickerChange: (open: boolean) => void) {
  const [open, setOpen] = React.useState(false);
  const change = React.useCallback(
    (next: boolean) => {
      setOpen(next);
      onPickerChange(next);
    },
    [onPickerChange]
  );
  return [open, change] as const;
}

function DateChip({
  token,
  quickAdd,
  onPickerChange,
}: {
  token: QuickAddDateToken;
  quickAdd: QuickAdd;
  onPickerChange: (open: boolean) => void;
}) {
  const [open, setOpen] = usePicker(onPickerChange);
  const { date, time } = token;
  return (
    <Popover isPresented={open} onIsPresentedChange={setOpen} arrowEdge="bottom">
      <Popover.Trigger>
        <Button onPress={() => setOpen(true)} modifiers={[buttonStyle('plain')]}>
          <ChipLabel icon="calendar" label={dateChipLabel(date, time)} color={ACCENT} fill={ACCENT_FILL} />
        </Button>
      </Popover.Trigger>
      <Popover.Content>
        <VStack spacing={12} modifiers={[padding({ all: 16 }), frame({ width: 330 })]}>
          <DatePicker
            selection={localDue(date, time)}
            displayedComponents={time ? ['date', 'hourAndMinute'] : ['date']}
            range={{ start: new Date() }}
            onDateChange={(picked) =>
              quickAdd.choose(token.key, {
                kind: 'date',
                date: calendarOf(picked),
                time: time ? clockOf(picked) : null,
              })
            }
            modifiers={[datePickerStyle('graphical'), labelsHidden()]}
          />
          <HStack>
            <Button
              onPress={() =>
                quickAdd.choose(token.key, { kind: 'date', date, time: time ? null : DEFAULT_TIME })
              }
              modifiers={[buttonStyle('borderless')]}>
              <Text>{time ? 'Remove time' : 'Add time'}</Text>
            </Button>
            <Spacer />
            <Button
              onPress={() => {
                setOpen(false);
                quickAdd.keepAsText(token.key);
              }}
              modifiers={[buttonStyle('borderless')]}>
              <Text>Keep as text</Text>
            </Button>
          </HStack>
        </VStack>
      </Popover.Content>
    </Popover>
  );
}

function ProjectChip({
  token,
  quickAdd,
  text,
  onPickerChange,
}: {
  token: QuickAddProjectToken;
  quickAdd: QuickAdd;
  text: string;
  onPickerChange: (open: boolean) => void;
}) {
  const [open, setOpen] = usePicker(onPickerChange);
  return (
    <Popover isPresented={open} onIsPresentedChange={setOpen} arrowEdge="bottom">
      <Popover.Trigger>
        <Button onPress={() => setOpen(true)} modifiers={[buttonStyle('plain')]}>
          <ChipLabel icon="folder" label={token.name} color={ACCENT} fill={ACCENT_FILL} />
        </Button>
      </Popover.Trigger>
      <Popover.Content>
        <VStack spacing={0} modifiers={[padding({ vertical: 8 }), frame({ width: 260 })]}>
          <ScrollView modifiers={[frame({ maxHeight: 280 })]}>
            <VStack spacing={0}>
              {quickAdd.projects.map((project) => (
                <Button
                  key={project.id}
                  onPress={() => {
                    setOpen(false);
                    quickAdd.choose(token.key, { kind: 'project', projectId: project.id, name: project.name });
                  }}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack
                    modifiers={[
                      padding({ horizontal: 16, vertical: 10 }),
                      frame({ maxWidth: Infinity }),
                      contentShape(shapes.rectangle()),
                    ]}>
                    <Text modifiers={[foregroundStyle(text)]}>{project.name}</Text>
                    <Spacer />
                    {project.id === token.projectId ? (
                      <Image systemName="checkmark" size={14} color={ACCENT} />
                    ) : null}
                  </HStack>
                </Button>
              ))}
            </VStack>
          </ScrollView>
          <Divider />
          <Button
            onPress={() => {
              setOpen(false);
              quickAdd.keepAsText(token.key);
            }}
            modifiers={[buttonStyle('plain')]}>
            <HStack
              modifiers={[
                padding({ horizontal: 16, vertical: 10 }),
                frame({ maxWidth: Infinity }),
                contentShape(shapes.rectangle()),
              ]}>
              <Text modifiers={[foregroundStyle(MUTED)]}>Keep as text</Text>
              <Spacer />
            </HStack>
          </Button>
        </VStack>
      </Popover.Content>
    </Popover>
  );
}
