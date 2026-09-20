import { Alert } from 'react-native';
export function useRouter() {
  return {
    push: () => Alert.alert('Habit information', 'Synthetic UI fixture. No account requests.'),
    replace: () => {},
    back: () => {},
  };
}
