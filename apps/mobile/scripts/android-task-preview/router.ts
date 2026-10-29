import { useEffect } from 'react';
import { create } from 'zustand';

type Route = string | { pathname: string; params?: Record<string, string> };
export const useFixtureNavigation = create<{ route: Route | null }>(() => ({ route: null }));
const navigate = (route: Route) => useFixtureNavigation.setState({ route });
const router = { push: navigate, replace: navigate };
export const useRouter = () => router;
export const useFocusEffect = useEffect;
export const Stack = { Screen: () => null };

export const useLocalSearchParams = () => useFixtureNavigation((state) => typeof state.route === "object" ? state.route?.params ?? {} : {});
