import * as React from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { RNHostView } from '@expo/ui/swift-ui';
import { StudioCard } from '../../components/native/deck/cards/StudioCard';
import { GitHubCard } from '../../components/native/deck/cards/GitHubCard';
import { WeeklyCard } from '../../components/card-studio/StudioCard';
import { GoalPreview } from '../../components/goals/goal-preview';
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
const phonePages = [
  { id: 'attention', title: 'Signin', render: () => <NativeCard /> },
  { id: 'today', title: 'Today', render: () => <NativeCard short /> },
  {
    id: 'habit',
    title: 'Guitar practice',
    render: () => <HabitContributionCard habitId={habitId} />,
  },
];
function WeekTile() {
  const card = <WeeklyCard preview variant="glance" />;
  return Platform.OS === 'ios' ? <RNHostView>{card}</RNHostView> : card;
}
function GoalTile() {
  const [variant, setVariant] = React.useState<'glance' | 'act'>('glance');
  const card = (
    <GoalPreview
      variant={variant}
      onFlip={() => setVariant(variant === 'glance' ? 'act' : 'glance')}
    />
  );
  return Platform.OS === 'ios' ? <RNHostView>{card}</RNHostView> : card;
}
export const useVisibleDeckPages = () => {
  const { width } = useWindowDimensions();
  return width < 700
    ? phonePages
    : [
        phonePages[1],
        phonePages[2],
        { id: 'focus', title: 'Focus', render: () => <StudioCard id="focus" /> },
        { id: 'github', title: 'GitHub', render: () => <GitHubCard /> },
        { id: 'goal', title: 'Goal', render: () => <GoalTile /> },
        { id: 'weekly', title: 'Weekly', render: () => <WeekTile /> },
        phonePages[0],
        { id: 'more', title: 'Another task', render: () => <NativeCard /> },
        { id: 'habits', title: 'Daily rhythm', render: () => <StudioCard id="habits" /> },
      ];
};
const weeks = Array.from({ length: 53 }, (_, week) => ({
  contributionDays: Array.from({ length: 7 }, (_, day) => ({
    date: new Date(Date.UTC(2025, 9, 26 + week * 7 + day)).toISOString().slice(0, 10),
    contributionCount: (week + day) % 5,
    contributionLevel: [
      'NONE',
      'FIRST_QUARTILE',
      'SECOND_QUARTILE',
      'THIRD_QUARTILE',
      'FOURTH_QUARTILE',
    ][(week + day) % 5],
  })),
}));
export const useGitHubContributions = () => ({
  data: {
    status: 'ready',
    snapshot: { login: 'example', totalContributions: 742, weeks, fetchedAt: Date.now() },
  },
  connected: true,
  isAccountLoaded: true,
  isFetching: false,
  isPending: false,
  isError: false,
  connectionError: false,
  refetch: refreshCards,
  now: Date.now(),
  scope: 'synthetic',
});
export const useConnectGitHub = () => ({ connecting: false, connect: openControls, error: null });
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
