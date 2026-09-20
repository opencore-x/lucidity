import { Pressable, Text, View } from 'react-native';
import {
  BookOpen,
  Check,
  Code2,
  Dumbbell,
  Footprints,
  Guitar,
  Heart,
  Leaf,
  Moon,
  Music2,
  Pencil,
  Droplets,
  type LucideIcon,
} from 'lucide-react-native';
import { HABIT_ICONS, HabitIconSchema, type HabitIcon } from '@lucidity/shared';
import { FONTS } from '@/lib/fonts';

const icons: Record<HabitIcon, LucideIcon> = {
  check: Check,
  book: BookOpen,
  guitar: Guitar,
  dumbbell: Dumbbell,
  walk: Footprints,
  water: Droplets,
  leaf: Leaf,
  heart: Heart,
  moon: Moon,
  pencil: Pencil,
  code: Code2,
  music: Music2,
};
export function HabitGlyph({
  icon,
  color,
  size = 16,
}: {
  icon: HabitIcon;
  color: string;
  size?: number;
}) {
  const Glyph = icons[icon];
  return (
    <Glyph
      size={size}
      color={color}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

export function HabitIconPicker({
  value,
  onChange,
  disabled,
  foreground,
  muted,
  accent,
  surface,
}: {
  value: HabitIcon;
  onChange: (icon: HabitIcon) => void;
  disabled?: boolean;
  foreground: string;
  muted: string;
  accent: string;
  surface: string;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: muted, fontFamily: FONTS.regular, fontSize: 12 }}>
        Habit icon · {HABIT_ICONS[value]}
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Habit icon"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {HabitIconSchema.options.map((icon) => (
          <Pressable
            key={icon}
            accessibilityRole="radio"
            accessibilityLabel={`${HABIT_ICONS[icon]} icon`}
            accessibilityState={{ checked: value === icon, disabled: !!disabled }}
            disabled={disabled}
            onPress={() => onChange(icon)}
            style={({ pressed }) => ({
              width: 44,
              minHeight: 48,
              borderRadius: 12,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: value === icon ? 2 : 0,
              borderColor: foreground,
              backgroundColor: value === icon ? surface : 'transparent',
              opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
            })}>
            <HabitGlyph icon={icon} color={value === icon ? accent : muted} size={22} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}
