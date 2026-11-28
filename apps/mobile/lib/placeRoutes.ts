import type { CommandDestination } from '@lucidity/shared';
import { INBOX_PROJECT_ID } from '@/utils/helpers';

/**
 * Where each place Fast AI can go to lives in the app. Typed as a full record, so a place added
 * to `COMMAND_DESTINATIONS` doesn't compile until it has a route here. The other direction is
 * `placeRoutes.test.ts`: a screen added under `app/` fails it until it is either a place here or
 * listed in `NOT_PLACES` with the reason.
 *
 * Routes inside a tab are group-qualified, so they are reached from anywhere (including a screen
 * pushed over the tabs) rather than resolving to whichever copy the current stack has.
 *
 * Standups and procurement belong to an organization and Profile to whoever is signed in, so
 * their routes are made when they are opened, and Lucid's conversation is a sheet rather than a
 * route (see useActCommands).
 */
export const PLACE_ROUTES: Record<Exclude<CommandDestination, 'standups' | 'procurement' | 'profile' | 'ask_lucid'>, string> = {
  dash: '/(tabs)/(dashboard)',
  plan: '/(tabs)/(dashboard)/plan',
  deck: '/(tabs)/(dashboard)/deck',
  search: '/(tabs)/(search)',
  today: '/(tabs)/(dashboard)/today',
  inbox: `/project/${INBOX_PROJECT_ID}`,
  projects: '/(tabs)/(projects)/projects',
  milestones: '/(tabs)/(dashboard)/milestones',
  notes: '/(tabs)/(dashboard)/notes',
  journal: '/journal',
  habits: '/habits',
  chat: '/(tabs)/(chat)/chat',
  code: '/(tabs)/(code)',
  team: '/(tabs)/(team)',
  notifications: '/notifications',
  settings: '/settings',
  voice: '/voice',
  computer: '/connect-computer',
  computer_settings: '/lucid-daemon',
  automations: '/automations',
  trash: '/trash',
  apple_watch: '/apple-watch',
  tab_bar: '/tab-bar',
  organizations: '/organizations',
  api_key: '/api-key',
  edit_profile: '/profile/edit',
  connections: '/(tabs)/(chat)/connections',
  review: '/review',
  weekly_review: '/weekly-review',
  focus: '/focus',
  card_studio: '/card-studio',
};

/** Screens that are deliberately not places, each with why. Routes with a `[param]` never are. */
export const NOT_PLACES: Record<string, string> = {
  '/provider-accounts': 'provider account management for the selected computer, opened from Settings; no Fast AI phrase yet',
  '/repository-requests': 'repository request review opened from Settings or a project; no Fast AI phrase yet',
  '/devices': 'account device management opened from Settings',
  '/memory': 'private memory controls opened from Settings; no Fast AI phrase yet',
  '/recall/source': 'an exact source revision opened from a citation with its account and computer scope',
  '/(tabs)/(code)/sources': 'original messages opened from a timeline with its repository and conversation scope',
  '/coding-activity': 'a Live Activity link that resolves its selected coding session',
  '/live-activities': 'Live Activity preferences opened from Settings; no Fast AI phrase yet',
  '/followups': 'private follow-up reminders opened from Settings; no Fast AI phrase yet',
  '/task-sync': 'saved-change recovery, opened from Tasks or Settings when local sync is enabled',
  '/(tabs)/(code)/task-handoff': 'an explicit handoff for one task, opened from its sheet',
  '/goal': 'one goal and its creation flow, opened from a Deck card',
  '/goals': 'goal browser opened from Dashboard or Tasks; no Fast AI phrase yet',
  '/account/delete': 'deliberate account deletion flow opened from Settings',
  '/ai-features': 'the consent switch for hosted AI, opened from Settings; never reached by an AI instruction',
  '/messaging-safety': 'blocking and reporting for one person, opened from their chat, their profile or Settings',
  '/(auth)/sign-in': 'signed out only',
  '/sso-callback': 'sign-in redirect',
  '/welcome': 'first run only',
  '/(tabs)/(search)/milestones': 'copy of Milestones for the Tasks tab',
  '/(tabs)/(search)/projects': 'copy of Projects for the Tasks tab',
  '/(tabs)/(search)/today': 'copy of Today planning for the Tasks tab',
  '/(tabs)/(dashboard)/due-today': 'due-date task list opened from Today planning',
  '/(tabs)/(search)/due-today': 'copy of the due-date task list for the Tasks tab',
  '/automation-create': 'a form for a new automation, not somewhere to go',
  '/(tabs)/(code)/repo-settings': 'worktree setup for one repository, opened from that repository\'s chat',
  '/(tabs)/(code)/archived-worktrees': 'archived worktrees for one repository, opened from its settings',
  '/card-info': 'about one card, opened from that card',
  '/github-connect': 'a step of connecting GitHub',
  '/team-organizations': 'a picker for switching organization',
  '/profile/edit/handle': 'one field of Edit profile',
};
