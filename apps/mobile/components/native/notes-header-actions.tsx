import { Keyboard, Pressable, View } from 'react-native';
import { Moon, PanelRight, Sun } from 'lucide-react-native';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';

export function NotesHeaderActions({
  onOpenFiles,
  showAppearance = false,
}: {
  onOpenFiles(): void;
  showAppearance?: boolean;
}) {
  const { colorScheme, setColorScheme } = useColorScheme();
  const colors = useThemeColors();
  const dark = colorScheme === 'dark';
  const AppearanceIcon = dark ? Sun : Moon;
  const button = {
    width: 44,
    height: 44,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {showAppearance && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          onPress={() => setColorScheme(dark ? 'light' : 'dark')}
          style={({ pressed }) => ({ ...button, opacity: pressed ? 0.5 : 1 })}>
          <AppearanceIcon size={21} strokeWidth={1.7} color={colors.foreground} />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Browse files"
        accessibilityHint="Open the folder and file drawer"
        onPress={() => {
          Keyboard.dismiss();
          onOpenFiles();
        }}
        style={({ pressed }) => ({ ...button, opacity: pressed ? 0.5 : 1 })}>
        <PanelRight size={22} strokeWidth={1.7} color={colors.foreground} />
      </Pressable>
    </View>
  );
}
