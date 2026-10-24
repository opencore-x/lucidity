import { Redirect, useLocalSearchParams } from 'expo-router';

/** Keep saved project links and quick capture inside the tab navigator. */
export default function ProjectRedirect() {
  const { id, quickCapture } = useLocalSearchParams<{ id: string; quickCapture?: string }>();
  return <Redirect withAnchor href={{ pathname: '/(tabs)/(projects)/project/[id]', params: { id, ...(quickCapture ? { quickCapture } : {}) } }} />;
}
