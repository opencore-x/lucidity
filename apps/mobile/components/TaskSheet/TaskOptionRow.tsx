import * as React from 'react';
import { HStack, Image, Text, Menu, Button } from '@expo/ui/swift-ui';
import {
  frame,
  foregroundStyle,
  lineLimit,
  truncationMode,
  contentShape,
  shapes,
  disabled,
} from '@/lib/ui/modifiers';

const ICON_BLUE = '#0A84FF';
const ICON_SIZE = 22;
const ICON_COL = 30;
const MENU_VALUE_GRAY = '#8E8E93';
type MenuOption = { value: string; label: string };

export function TaskOptionRow({
  icon,
  label,
  value,
  options,
  selection,
  onSelect,
  readOnly = false,
}: {
  icon: React.ComponentProps<typeof Image>['systemName'];
  label: string;
  value: string;
  options: readonly MenuOption[];
  selection: string;
  onSelect: (value: string) => void;
  readOnly?: boolean;
}) {
  return (
    <HStack spacing={8}>
      <Image
        systemName={icon}
        size={ICON_SIZE}
        color={ICON_BLUE}
        modifiers={[frame({ width: ICON_COL })]}
      />
      <Text>{label}</Text>
      <Menu
        modifiers={[disabled(readOnly)]}
        label={
          <HStack
            spacing={4}
            modifiers={[
              frame({ maxWidth: Infinity, alignment: 'trailing' }),
              contentShape(shapes.rectangle()),
            ]}>
            <Text
              modifiers={[
                foregroundStyle(MENU_VALUE_GRAY),
                lineLimit(1),
                truncationMode('tail'),
                frame({ maxWidth: Infinity, alignment: 'trailing' }),
              ]}>
              {value}
            </Text>
            <Image systemName="chevron.up.chevron.down" size={12} color={MENU_VALUE_GRAY} />
          </HStack>
        }>
        {options.map((o) => (
          <Button
            key={o.value}
            label={o.label}
            systemImage={o.value === selection ? 'checkmark' : undefined}
            onPress={() => {
              if (o.value !== selection) onSelect(o.value);
            }}
          />
        ))}
      </Menu>
    </HStack>
  );
}
