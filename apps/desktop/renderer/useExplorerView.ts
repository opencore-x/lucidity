import { useCallback, useState } from 'react';
import { activityOverviews } from './activityResources';

type View = 'activity' | 'files' | 'changes' | 'search';
export function useExplorerView(conversationKey: string, visible = true) {
  const [selections, setSelections] = useState<Record<string, View>>({});
  const [availability, setAvailability] = useState({ key: conversationKey, ready: false });
  if (availability.key !== conversationKey || (!visible && availability.ready)) setAvailability({ key: conversationKey, ready: false });
  const ready = visible && (!!activityOverviews.peek(conversationKey)?.overview ||
    (availability.key === conversationKey && availability.ready));
  const manual = selections[conversationKey];
  const setView = useCallback((manual: View) => {
    setSelections(previous => ({ ...previous, [conversationKey]: manual }));
  }, [conversationKey]);
  const activityReady = useCallback(() => {
    if (!visible) return;
    setAvailability(previous => previous.key !== conversationKey || previous.ready ? previous : { ...previous, ready: true });
  }, [conversationKey, visible]);
  return {
    view: manual ?? (ready ? 'activity' : 'files'),
    setView,
    activityReady,
    watchActivity: !manual || manual === 'activity',
    automaticActivity: !manual && ready,
  };
}
