import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import { useColorScheme } from '@/hooks/useColorScheme';

/** Shared Android sheet for core task/project editing. Uses the same keyboard-aware
 * modal as authentication, so the editor remains reachable under edge-to-edge. */
export function EntityEditor({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const sheet = React.useRef<{ present: () => void; dismiss: () => void } | null>(null);
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    const modal = sheet.current;
    modal?.present();
    return () => {
      mounted.current = false;
      modal?.dismiss();
    };
  }, []);
  return (
    <BottomSheetModal
      ref={(value) => {
        sheet.current = value;
      }}
      onDismiss={() => {
        if (mounted.current) onClose();
      }}
      snapPoints={['85%']}
      enableDynamicSizing={false}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustPan"
      backgroundStyle={{ backgroundColor: dark ? '#211F26' : '#F7F2FA' }}
      handleIndicatorStyle={{ backgroundColor: '#8E8E93' }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop
          {...props}
          appearsOnIndex={0}
          disappearsOnIndex={-1}
          pressBehavior="close"
        />
      )}>
      <BottomSheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.header}>
          <Text style={[styles.heading, { color: dark ? '#FFFFFF' : '#1D1B20' }]}>{title}</Text>
          <EditorAction label="Close" onPress={onClose} />
        </View>
        {children}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

export function EditorAction({
  label,
  onPress,
  disabled = false,
  destructive = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, { opacity: disabled ? 0.45 : 1 }]}>
      <Text
        style={{
          fontSize: 16,
          color: destructive ? '#FF453A' : colorScheme === 'dark' ? '#D0BCFF' : '#6750A4',
        }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function EditorField({
  label,
  value,
  onChangeText,
  editable = true,
  multiline = false,
  maxLength,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  editable?: boolean;
  multiline?: boolean;
  maxLength?: number;
}) {
  const { colorScheme } = useColorScheme();
  const color = colorScheme === 'dark' ? '#FFFFFF' : '#1D1B20';
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color, fontSize: 14 }}>{label}</Text>
      <BottomSheetTextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        editable={editable}
        multiline={multiline}
        maxLength={maxLength}
        style={[styles.input, { color, minHeight: multiline ? 100 : 48, textAlignVertical: 'top' }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { fontSize: 22, fontWeight: '600' },
  action: { minHeight: 44, paddingVertical: 12, paddingHorizontal: 8, justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: '#8E8E93', borderRadius: 12, padding: 12, fontSize: 16 },
});
