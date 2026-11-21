import type { ConversationOverviewState } from '@lucidity/shared';
import { ReadCache } from '../src/readCache';

// Workspace IDs include the account and computer; revisions isolate cleared conversations.
export const activityOverviews = new ReadCache<ConversationOverviewState>(20);
