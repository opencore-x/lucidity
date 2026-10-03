import { Alert } from 'react-native';
export const useLucid = () => ({
  ask: () =>
    Alert.alert('Discussion context prepared', 'No model is connected to this local fixture.'),
});
