import { Alert } from 'react-native';
import { useNavigation, usePreventRemove } from 'expo-router/react-navigation';

/** Covers back navigation and replacing the open document from the file drawer. */
export function useUnsavedNoteGuard(dirty: boolean) {
  const navigation = useNavigation();
  usePreventRemove(dirty, ({ data }) => {
    Alert.alert(
      'Keep your changes?',
      'Go back to save your note, or discard your unsaved changes.',
      [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
      ]
    );
  });
}
