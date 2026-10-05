import * as React from 'react';
import { Menu, Text, Button } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, padding, foregroundStyle, tint } from '@/lib/ui/modifiers';
import type { Task } from '@lucidity/shared';

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'deferred', label: 'Deferred' },
];

const STATUS_COLORS: Record<string, string> = {
  pending: '#9CA3AF',
  in_progress: '#3B82F6',
  completed: '#22C55E',
  blocked: '#EF4444',
  deferred: '#F59E0B',
};

interface StatusPillProps {
  status: Task['status'];
  onStatusChange: (status: Task['status']) => void;
  readOnly?: boolean;
}

export function StatusPill({ status, onStatusChange, readOnly = false }: StatusPillProps) {
  const currentOption = STATUS_OPTIONS.find((s) => s.value === status);
  const statusColor = STATUS_COLORS[status] ?? '#9CA3AF';
  const label = currentOption?.label ?? 'Pending';

  if (readOnly) {
    return (
      <Text modifiers={[
        foregroundStyle(statusColor),
        padding({ horizontal: 14, vertical: 7 }),
        accessibilityLabel(`Status: ${label}`),
      ]}>
        {label}
      </Text>
    );
  }

  return (
    <Menu
      label={label}
      modifiers={[buttonStyle('glass'), tint(statusColor), accessibilityLabel(`Status: ${label}`)]}>
      {STATUS_OPTIONS.map((s) => (
        <Button
          key={s.value}
          label={s.label}
          systemImage={s.value === status ? 'checkmark' : undefined}
          onPress={() => {
            if (s.value !== status) {
              onStatusChange(s.value as Task['status']);
            }
          }}
        />
      ))}
    </Menu>
  );
}
