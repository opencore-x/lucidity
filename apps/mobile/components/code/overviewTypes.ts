import type { ConversationOverview, ConversationOverviewState, ConversationSource } from '@lucidity/shared';

export interface ConversationOverviewSheetProps {
  visible: boolean;
  label: string;
  repoLabel: string;
  overview?: ConversationOverview;
  status?: ConversationOverviewState['status'];
  loading?: boolean;
  notice?: string;
  onRetry?: () => void;
  onOpenSources?: (sources: ConversationSource[]) => void;
  onClose: () => void;
}

export function overviewTimestamp(updatedAt: string): string {
  const date = new Date(updatedAt);
  return Number.isNaN(date.valueOf()) ? 'Activity' : `Activity · Updated ${date.toLocaleString(undefined,
    { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}
