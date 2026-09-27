import * as React from 'react';
import { Alert } from 'react-native';
const params = {};
export const Stack = { Screen: () => null };
export const useLocalSearchParams = () => params;
export function useFocusEffect(effect: () => void | (() => void)) { React.useEffect(effect, [effect]); }
export const useRouter = () => ({ push: () => Alert.alert('Preview navigation', 'The real app opens this destination.'), replace: () => {}, back: () => {} });
