import type { WorkspaceMode } from '@lucidity/shared';

/**
 * The data behind the session actions fab, in a module with no platform twin.
 *
 * `SessionActionsMenu.android.tsx` cannot import `./SessionActionsMenu` — Metro resolves the
 * platform extension first, so that specifier resolves back to the twin and the module recurses
 * until the stack blows. Both files re-export what is here, so call sites keep importing these
 * names from `@/components/native/SessionActionsMenu`.
 */

/**
 * What the Mac has said about coding in a checkout (#121). The daemon answers `repos` with
 * `allowInPlace` per repo, so the three real answers are distinguishable — and must be, because
 * they look identical from a single boolean:
 *
 * - `allowed` / `denied`: the daemon told us, either way.
 * - `unsupported`: it answered, but predates the field. The option can't work until it's
 *   rebuilt, and hiding it here is how you spend an evening wondering where the feature went.
 * - `unknown`: it hasn't answered yet (socket opening, daemon offline). Nothing to act on.
 */
export type InPlaceSupport = 'allowed' | 'denied' | 'unsupported' | 'unknown';

export function inPlaceSupportOf(row: { allowInPlace?: boolean } | undefined): InPlaceSupport {
  if (!row) return 'unknown';
  if (row.allowInPlace === true) return 'allowed';
  if (row.allowInPlace === false) return 'denied';
  return 'unsupported'; // a daemon from before #121 — it never sends the field
}

/** The PR row, when there is one to show. `number` labels it and turns the fab yellow; `onPress`
 *  opens whatever that PR row means here — the repo's in-app list on a session, this worker's own
 *  PR on a worker screen. */
export interface PrTarget {
  number?: number;
  onPress: () => void;
}

/** The workspace radio pair (#121). Only a repo session can switch, so a worker omits this. */
export interface WorkspaceChoice {
  mode: WorkspaceMode;
  inPlace: InPlaceSupport;
  onSelect: (mode: WorkspaceMode) => void;
}

/** Props both platforms take. Split out so the two menus cannot drift apart in what they accept. */
export interface SessionActionsProps {
  /** faint disc behind the glass so text stops bleeding through (see FAB_SCRIM) */
  scrim: string;
  /** Hostname the daemon advertises on presence — titles the workspace section. */
  machine?: string | null;
  /** `https://github.com/owner/repo`, when the repo's `origin` is a github.com remote. */
  githubBase?: string;
  /** Local file URI for the Octocat, or null on the frame before it resolves. */
  githubMarkUri: string | null;
  /** Same, for octicons' git-pull-request. */
  prMarkUri: string | null;
  /** The PR this chat's branch produced, if any — tints the fab yellow and names the number. */
  pr?: PrTarget;
  /** Present only where the workspace can actually be switched (a repo session). */
  workspace?: WorkspaceChoice;
  onShare: () => void;
  /** Present only where there's a thread to wipe — a worker's transcript is its run. */
  onClear?: () => void;
  onClose: () => void;
  /** VoiceOver text for the destructive row; the ControlGroup itself draws icons only. */
  closeLabel?: string;
}
