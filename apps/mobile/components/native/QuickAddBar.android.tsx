import * as React from 'react';
import {
  AssistChip,
  DatePickerDialog,
  DropdownMenu,
  DropdownMenuItem,
  FlowRow,
  Host,
  Icon,
  SuggestionChip,
  Text,
  TimePickerDialog,
  useMaterialColors,
} from '@expo/ui/jetpack-compose';
import type {
  CalendarDate,
  ClockTime,
  QuickAddDateToken,
  QuickAddProject,
  QuickAddProjectToken,
} from '@lucidity/shared/quick-add';
import { useColorScheme } from '@/hooks/useColorScheme';
import type { QuickAdd } from '@/hooks/useQuickAdd';
import { ANDROID_ACCENT, HOST_SEED } from '@/lib/androidTheme';
import { FONTS } from '@/lib/fonts';
import { clockOf, dateChipLabel, localDue } from '@/lib/quickAdd';
import { dateForPicker } from '@/lib/taskSheet';
import { Calendar, Folder } from '@/components/TaskSheet/taskSheetIcons.android';

/** Suggestions are offers, not recognised values: the composer's own muted grey. */
const MUTED_GRAY = '#8E8E93';
/** The chip outline: the accent at low alpha. Compose's generated outline is tinted warm. */
const hairline = (accent: string) => `${accent}40`;

/** A time picked for a date that had none. Morning, the most common first guess. */
const DEFAULT_TIME: ClockTime = { hour: 9, minute: 0 };

type Props = {
  quickAdd: QuickAdd;
  scheme: 'light' | 'dark';
  onComplete: (project: QuickAddProject) => void;
  onPickerChange: (open: boolean) => void;
};

type Dialog = { key: string; mode: 'date' | 'time'; date: CalendarDate; time: ClockTime | null };

/**
 * Android twin of the composer's quick-add chips (Lucidity #459). Same tokens and choices as
 * iOS, drawn as Material chips: a chip opens a menu, and "Change date"/"Change time" open the
 * same Compose date and time dialogs the task sheet uses.
 */
export function QuickAddBar({ quickAdd, scheme, onComplete, onPickerChange }: Props) {
  const { colorScheme } = useColorScheme();
  const [dialog, setDialog] = React.useState<Dialog | null>(null);
  const { tokens, suggestions } = quickAdd;
  if (!tokens.length && !suggestions && !dialog) return null;
  const closeDialog = () => {
    setDialog(null);
    onPickerChange(false);
  };
  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={colorScheme}
      seedColor={HOST_SEED}
      style={{ alignSelf: 'stretch' }}>
      <Chips
        quickAdd={quickAdd}
        accent={ANDROID_ACCENT[scheme]}
        onComplete={onComplete}
        onPickerChange={onPickerChange}
        onDialog={(next) => {
          onPickerChange(true);
          setDialog(next);
        }}
      />
      {dialog?.mode === 'date' ? (
        <DateDialog dialog={dialog} quickAdd={quickAdd} onClose={closeDialog} />
      ) : null}
      {dialog?.mode === 'time' ? (
        <TimeDialog dialog={dialog} quickAdd={quickAdd} onClose={closeDialog} />
      ) : null}
    </Host>
  );
}

function Chips({
  quickAdd,
  accent,
  onComplete,
  onPickerChange,
  onDialog,
}: {
  quickAdd: QuickAdd;
  /** The app's neutral accent, not Compose's generated primary, so chips match the composer. */
  accent: string;
  onComplete: (project: QuickAddProject) => void;
  onPickerChange: (open: boolean) => void;
  onDialog: (dialog: Dialog) => void;
}) {
  return (
    <FlowRow horizontalArrangement={{ spacedBy: 8 }} verticalArrangement={{ spacedBy: 4 }}>
      {/* Keyed by kind, not by the words: editing a chip rewrites them, and a remount would
          close its popover mid-pick. There is at most one of each. */}
      {quickAdd.tokens.map((token) =>
        token.kind === 'date' ? (
          <DateChip
            key={token.kind}
            token={token}
            quickAdd={quickAdd}
            accent={accent}
            onPickerChange={onPickerChange}
            onDialog={onDialog}
          />
        ) : (
          <ProjectChip
            key={token.kind}
            token={token}
            quickAdd={quickAdd}
            accent={accent}
            onPickerChange={onPickerChange}
          />
        )
      )}
      {quickAdd.suggestions?.projects.map((project) => (
        <SuggestionChip
          key={project.id}
          onClick={() => onComplete(project)}
          border={{ width: 1, color: hairline(accent) }}>
          <SuggestionChip.Label>
            <Label color={MUTED_GRAY}>{`#${project.name}`}</Label>
          </SuggestionChip.Label>
        </SuggestionChip>
      ))}
    </FlowRow>
  );
}

function Label({ children, color }: { children: string; color: string }) {
  return (
    <Text color={color} style={{ fontSize: 14, lineHeight: 20, letterSpacing: 0, fontFamily: FONTS.medium }}>
      {children}
    </Text>
  );
}

function MenuText({ children, color, bold = false }: { children: string; color: string; bold?: boolean }) {
  return (
    <Text
      color={color}
      style={{ fontSize: 15, lineHeight: 20, letterSpacing: 0, fontFamily: bold ? FONTS.semibold : FONTS.regular }}>
      {children}
    </Text>
  );
}

function useMenu(onPickerChange: (open: boolean) => void) {
  const [expanded, setExpanded] = React.useState(false);
  const set = React.useCallback(
    (next: boolean) => {
      setExpanded(next);
      onPickerChange(next);
    },
    [onPickerChange]
  );
  return [expanded, set, setExpanded] as const;
}

function DateChip({
  token,
  quickAdd,
  accent,
  onPickerChange,
  onDialog,
}: {
  token: QuickAddDateToken;
  quickAdd: QuickAdd;
  accent: string;
  onPickerChange: (open: boolean) => void;
  onDialog: (dialog: Dialog) => void;
}) {
  const colors = useMaterialColors();
  const [expanded, setExpanded, hideMenuOnly] = useMenu(onPickerChange);
  const { date, time } = token;
  // Hand over from the menu to a dialog without reporting "closed" in between, which would let
  // the composer read the gap as the field being abandoned.
  const open = (mode: Dialog['mode']) => {
    hideMenuOnly(false);
    onDialog({ key: token.key, mode, date, time });
  };
  const item = (label: string, onClick: () => void) => (
    <DropdownMenuItem onClick={onClick}>
      <DropdownMenuItem.Text>
        <MenuText color={colors.onSurface}>{label}</MenuText>
      </DropdownMenuItem.Text>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>
        <AssistChip onClick={() => setExpanded(true)} border={{ width: 1, color: hairline(accent) }}>
          <AssistChip.LeadingIcon>
            <Icon source={Calendar} size={18} tint={accent} />
          </AssistChip.LeadingIcon>
          <AssistChip.Label>
            <Label color={accent}>{dateChipLabel(date, time)}</Label>
          </AssistChip.Label>
        </AssistChip>
      </DropdownMenu.Trigger>
      <DropdownMenu.Items>
        {item('Change date', () => open('date'))}
        {item(time ? 'Change time' : 'Add time', () => open('time'))}
        {time
          ? item('Remove time', () => {
              setExpanded(false);
              quickAdd.choose(token.key, { kind: 'date', date, time: null });
            })
          : null}
        {item('Keep as text', () => {
          setExpanded(false);
          quickAdd.keepAsText(token.key);
        })}
      </DropdownMenu.Items>
    </DropdownMenu>
  );
}

function ProjectChip({
  token,
  quickAdd,
  accent,
  onPickerChange,
}: {
  token: QuickAddProjectToken;
  quickAdd: QuickAdd;
  accent: string;
  onPickerChange: (open: boolean) => void;
}) {
  const colors = useMaterialColors();
  const [expanded, setExpanded] = useMenu(onPickerChange);
  return (
    <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
      <DropdownMenu.Trigger>
        <AssistChip onClick={() => setExpanded(true)} border={{ width: 1, color: hairline(accent) }}>
          <AssistChip.LeadingIcon>
            <Icon source={Folder} size={18} tint={accent} />
          </AssistChip.LeadingIcon>
          <AssistChip.Label>
            <Label color={accent}>{token.name}</Label>
          </AssistChip.Label>
        </AssistChip>
      </DropdownMenu.Trigger>
      <DropdownMenu.Items>
        {quickAdd.projects.map((project) => (
          <DropdownMenuItem
            key={project.id}
            onClick={() => {
              setExpanded(false);
              quickAdd.choose(token.key, { kind: 'project', projectId: project.id, name: project.name });
            }}>
            <DropdownMenuItem.Text>
              {/* The item has no icon slot, so the current project is marked by colour instead. */}
              <MenuText
                color={project.id === token.projectId ? accent : colors.onSurface}
                bold={project.id === token.projectId}>
                {project.name}
              </MenuText>
            </DropdownMenuItem.Text>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem
          onClick={() => {
            setExpanded(false);
            quickAdd.keepAsText(token.key);
          }}>
          <DropdownMenuItem.Text>
            <MenuText color={colors.onSurfaceVariant}>Keep as text</MenuText>
          </DropdownMenuItem.Text>
        </DropdownMenuItem>
      </DropdownMenu.Items>
    </DropdownMenu>
  );
}

function DateDialog({ dialog, quickAdd, onClose }: { dialog: Dialog; quickAdd: QuickAdd; onClose: () => void }) {
  const colors = useMaterialColors();
  return (
    <DatePickerDialog
      color={colors.primary}
      initialDate={dateForPicker(localDue(dialog.date, null))}
      selectableDates={{ start: new Date(dateForPicker(new Date())) }}
      onDismissRequest={onClose}
      onDateSelected={(picked) => {
        // Compose reports the chosen calendar day at UTC midnight.
        const date = { year: picked.getUTCFullYear(), month: picked.getUTCMonth() + 1, day: picked.getUTCDate() };
        quickAdd.choose(dialog.key, { kind: 'date', date, time: dialog.time });
        onClose();
      }}
    />
  );
}

function TimeDialog({ dialog, quickAdd, onClose }: { dialog: Dialog; quickAdd: QuickAdd; onClose: () => void }) {
  const colors = useMaterialColors();
  return (
    <TimePickerDialog
      color={colors.primary}
      initialDate={localDue(dialog.date, dialog.time ?? DEFAULT_TIME).toISOString()}
      onDismissRequest={onClose}
      onDateSelected={(picked) => {
        quickAdd.choose(dialog.key, { kind: 'date', date: dialog.date, time: clockOf(picked) });
        onClose();
      }}
    />
  );
}
