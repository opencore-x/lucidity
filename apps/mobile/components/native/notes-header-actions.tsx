import { Keyboard, Pressable, View } from 'react-native';
import { PanelRight } from 'lucide-react-native';
import { useThemeColors } from '@/hooks/useColorScheme';

export function NotesHeaderActions({ onOpenFiles }: { onOpenFiles(): void }) {
  const colors = useThemeColors();
  const button = {
    width: 44,
    height: 44,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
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
