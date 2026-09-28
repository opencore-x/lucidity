import * as React from 'react';
import { HeaderGlassButton } from '../../components/native/HeaderGlassButton';
import { CardShell } from '../../components/native/deck/CardShell';
import { CardStatement } from '../../components/native/deck/CardStatement';
import { CardInfoContext } from '../../components/native/deck/CardInfoContext';
import { HabitContributionCard } from '../../components/native/deck/cards/HabitContributionCard';
import { habitId } from '../habit-preview/studio';
import { openControls } from './router';

const listeners = new Set<() => void>();
let loading = false;
const emit = () => listeners.forEach((listener) => listener());
export async function refreshCards() {
  loading = true;
  emit();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  loading = false;
  emit();
}
function NativeCard({ short = false }: { short?: boolean }) {
  const pending = React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => loading
  );
  return (
    <CardInfoContext.Provider value={openControls}>
      <CardShell
        icon="checklist"
        eyebrow={short ? 'Today' : 'Signin'}
        trailing="1h ago"
        action={{ label: 'Open task', onPress: openControls, busy: pending }}>
        <CardStatement>
          {pending
            ? 'Loading your next step…'
            : short
              ? 'Make room for a quiet afternoon.'
              : {
                  text: 'The missing MFA step blocks sign-in. Add it next so the flow can complete.',
                  segments: [
                    { text: 'The ', emphasis: false },
                    { symbol: 'flag' },
                    { text: 'missing MFA step ', emphasis: true },
                    { text: 'blocks sign-in. ', emphasis: false },
                    { symbol: 'arrow' },
                    { text: 'Add it next ', emphasis: true },
                    { text: 'so the flow can complete.', emphasis: false },
                  ],
                }}
        </CardStatement>
      </CardShell>
    </CardInfoContext.Provider>
  );
}
export const useVisibleDeckPages = () => [
  { id: 'attention', title: 'Signin', render: () => <NativeCard /> },
  { id: 'today', title: 'Today', render: () => <NativeCard short /> },
  {
    id: 'habit',
    title: 'Guitar practice',
    render: () => <HabitContributionCard habitId={habitId} />,
  },
];
export const useOrganizations = () => ({ data: [] });
export const useAttentionFetch = () => ({ refresh: refreshCards });
export const useAutomationRefresh = () => {};
export const useAutomationStore = () => false;
export const UserMenu = () => (
  <HeaderGlassButton
    systemImage="person.crop.circle"
    accessibilityLabel="Layout controls"
    onPress={openControls}
  />
);
