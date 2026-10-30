import * as React from 'react';
import { HStack, VStack, Image, Text, Menu, Button } from '@expo/ui/swift-ui';
import {
  font,
  fixedSize,
  frame,
  foregroundStyle,
  lineLimit,
  truncationMode,
  contentShape,
  shapes,
  disabled,
  accessibilityLabel,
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
  layout = 'inline',
}: {
  icon: React.ComponentProps<typeof Image>['systemName'];
  label: string;
  value: string;
  options: readonly MenuOption[];
  selection: string | readonly string[];
  onSelect: (value: string) => void;
  readOnly?: boolean;
  layout?: 'inline' | 'stacked';
}) {
  const optionsContent = options.map((o) => (
    <Button
      key={o.value}
      label={o.label}
      systemImage={
        (
          typeof selection === 'string'
            ? o.value === selection
            : selection.includes(o.value)
        )
          ? 'checkmark'
          : undefined
      }
      onPress={() => {
        if (typeof selection !== 'string' || o.value !== selection)
          onSelect(o.value);
      }}
    />
  ));
  if (layout === 'stacked')
    return (
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}
      >
        <Text
          modifiers={[font({ size: 13 }), foregroundStyle(MENU_VALUE_GRAY)]}
        >
          {label}
        </Text>
        <Menu
          modifiers={[
            disabled(readOnly),
            accessibilityLabel(`${label}: ${value}`),
          ]}
          label={
            <HStack
              spacing={8}
              modifiers={[
                frame({
                  minHeight: 44,
                  maxWidth: Infinity,
                  alignment: 'leading',
                }),
                contentShape(shapes.rectangle()),
              ]}
            >
              <Text
                modifiers={[
                  fixedSize({ horizontal: false, vertical: true }),
                  frame({ maxWidth: Infinity, alignment: 'leading' }),
                ]}
              >
                {value}
              </Text>
              <Image
                systemName="chevron.up.chevron.down"
                size={12}
                color={MENU_VALUE_GRAY}
              />
            </HStack>
          }
        >
          {optionsContent}
        </Menu>
      </VStack>
    );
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
        modifiers={[
          disabled(readOnly),
          accessibilityLabel(`${label}: ${value}`),
        ]}
        label={
          <HStack
            spacing={4}
            modifiers={[
              frame({ maxWidth: Infinity, alignment: 'trailing' }),
              contentShape(shapes.rectangle()),
            ]}
          >
            <Text
              modifiers={[
                foregroundStyle(MENU_VALUE_GRAY),
                lineLimit(1),
                truncationMode('tail'),
                frame({ maxWidth: Infinity, alignment: 'trailing' }),
              ]}
            >
              {value}
            </Text>
            <Image
              systemName="chevron.up.chevron.down"
              size={12}
              color={MENU_VALUE_GRAY}
            />
          </HStack>
        }
      >
        {optionsContent}
      </Menu>
    </HStack>
  );
}
