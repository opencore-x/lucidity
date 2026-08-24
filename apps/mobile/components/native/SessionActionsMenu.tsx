import * as React from 'react';
import { Linking } from 'react-native';
import type { WorkspaceMode } from '@lucidity/shared';
import { Image, Menu, Section, Button, ControlGroup, Text as UIText } from '@expo/ui/swift-ui';

import { resizable, frame, disabled } from '@/lib/ui/modifiers';
import {
  fabGlass,
  FAB_DIAMETER,
  FAB_ICON_SIZE,
  ACCENT,
  YELLOW,
} from '@/components/native/lucidChat';
import { MARK_BOX } from '@/components/native/GitHubMark';
import { hostLabelAtStart } from '@/lib/hostLabel';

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

/**
 * The controls for whatever chat you're standing in, on a glass FAB: where it works (#121), where
 * its code lives on GitHub, then a compact icon row of Close · Clear · Share. Everything here acts
 * on the thing on screen, and none of it is something you reach for often — which is why it isn't
 * in the way of switching sessions (that's <SessionMenu>, one circle up on the Code screen).
 *
 * One component serves both chats. On the Code screen it's the repo session's fab and carries the
 * full menu; on a worker's screen it carries what a worker has — no workspace to pick, nothing to
 * clear, and Close takes the worker off the board. The alternative was a second, nearly identical
 * fab, which is how the two drift.
 *
 * GitHub used to be a third fab of its own, an Octocat that turned yellow when the branch had an
 * open PR. Three stacked circles over a transcript is an Android idiom; iOS collapses this kind of
 * thing into one control with sections. The octocat survives as the Repository row's icon and the
 * yellow moved onto this fab's `ellipsis` — a template SF Symbol, so it tints at render time and
 * needs no pre-recolored asset. Yellow means the same thing on both fabs (this one and the session
 * switcher): something here wants you.
 */
export function SessionActionsMenu({
  scrim,
  machine,
  githubBase,
  githubMarkUri,
  prMarkUri,
  pr,
  workspace,
  onShare,
  onClear,
  onClose,
  closeLabel = 'Close',
}: {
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
}) {
  const prNumber = pr?.number;
  const prOpen = prNumber != null;
  const { mode, inPlace } = workspace ?? {};
  return (
    <Menu
      label={
        <Image
          systemName="ellipsis"
          size={FAB_ICON_SIZE}
          color={prOpen ? YELLOW : ACCENT}
          modifiers={fabGlass(FAB_DIAMETER, scrim)}
        />
      }>
      {/* Jump to the repo on GitHub, because navigating there in the GitHub app is painfully slow.
          Repository and Issues open the web pages, which need the base URL the daemon derives from
          the repo's `origin` remote; until that arrives — an older daemon, or a repo with no
          github.com remote — they're disabled rather than hidden, so the menu keeps a stable shape.
          Pull requests opens the in-app list (fast, and every row deep-links to GitHub).

          First section, so the octocat is the first icon the menu shows — this is the fab's most
          reached-for content, and it's the only section guaranteed to be present (the workspace one
          hides whenever the Mac hasn't offered a choice, which would otherwise leave the menu
          opening on a different row depending on what the daemon said).

          Repository and Pull requests carry GitHub's own artwork as custom label views rather than
          systemImages, which is the only way an image that isn't an SF Symbol can appear on a menu
          row — UIKit renders a row from an image+title pair and flattens the rest of the view. Each
          keeps an SF Symbol branch for the frame before the asset resolves, so if the artwork ever
          comes back missing on a device, those two branches are the whole fallback and GitHubMark
          can go. */}
      <Section title="GitHub">
        {githubMarkUri ? (
          <Button
            modifiers={githubBase ? [] : [disabled(true)]}
            onPress={() => githubBase && void Linking.openURL(githubBase)}>
            <UIText>Repository</UIText>
            <Image
              uiImage={githubMarkUri}
              modifiers={[resizable(), frame({ width: MARK_BOX, height: MARK_BOX })]}
            />
          </Button>
        ) : (
          // The asset is bundled, so this is the rare pre-resolve frame — keep the row's shape with
          // a symbol rather than blanking it. Also the fallback if UIKit won't render the octocat.
          <Button
            label="Repository"
            systemImage="chevron.left.forwardslash.chevron.right"
            modifiers={githubBase ? [] : [disabled(true)]}
            onPress={() => githubBase && void Linking.openURL(githubBase)}
          />
        )}
        {/* Abbreviated once a number is appended: "Pull requests · #191" is wide enough to wrap
            onto a second line, and a menu row that reflows as PRs open and close makes the whole
            menu change height. "Pull requests" alone fits, so only the numbered form contracts.

            This carried `arrow.triangle.branch` — a branch, which is the wrong object and is the
            shape GitHub itself uses for one. The exact glyph is octicons' git-pull-request, so it
            rides in as an image the same way the octocat does; `arrow.triangle.pull` is the nearest
            SF Symbol and covers the pre-resolve frame. Nothing is lost by using the image on this
            row in particular: it is the one row in the section that never disables, so the tinting
            a uiImage gives up (see GitHubMark) was never doing anything here. */}
        {pr ? (
          prMarkUri ? (
            <Button onPress={pr.onPress}>
              <UIText>{prOpen ? `PR · #${prNumber}` : 'Pull requests'}</UIText>
              <Image
                uiImage={prMarkUri}
                modifiers={[resizable(), frame({ width: MARK_BOX, height: MARK_BOX })]}
              />
            </Button>
          ) : (
            <Button
              label={prOpen ? `PR · #${prNumber}` : 'Pull requests'}
              systemImage="arrow.triangle.pull"
              onPress={pr.onPress}
            />
          )
        ) : null}
        {/* Stays an SF Symbol rather than joining the other two as artwork: this is the row that
            actually disables, and only a template symbol dims with its row. It therefore renders a
            little lighter than they do, and that is not fixable from here — `bold()` on a custom
            label view was tried on a device and changed nothing, so UIKit is flattening weight the
            same way it flattens the frame. Don't spend time on `font`/`imageScale` either; a menu
            row's symbol is UIKit's to draw. The only lever left is the symbol name. */}
        <Button
          label="Issues"
          systemImage="smallcircle.circle"
          modifiers={githubBase ? [] : [disabled(true)]}
          onPress={() => githubBase && void Linking.openURL(`${githubBase}/issues`)}
        />
      </Section>
      {/* Where this session works (#121). The nav subtitle spells out the branch, so these two
          only have to name the choice. Switching lives here rather than on the subtitle because a
          custom nav title view is never hit-tested. Hidden only when the Mac has actually refused.

          The two rows are a radio pair: filled disc = live, empty ring = the other. A bare
          `checkmark` on one row and a semantic icon on the other cannot work here — a Button's
          systemImage renders on the menu's TRAILING edge, the same slot a real selection tick
          would occupy, so the tick reads as just another icon and neither row looks chosen.

          Titled with the machine name rather than "Workspace": these two are directories on the
          Mac, and they now share a menu with a GitHub section that is emphatically not local.
          Naming the host the sections differ on ("Mac Mini" over "GitHub") is more concrete than
          "Local", and cheaper than making the reader infer it from the row labels. hostLabel's
          fallback ("Your computer") covers the frames before the daemon introduces itself. */}
      {workspace && inPlace !== 'denied' && inPlace !== 'unknown' ? (
        <Section title={hostLabelAtStart(machine)}>
          <Button
            label="Squad"
            systemImage={mode === 'worktree' ? 'largecircle.fill.circle' : 'circle'}
            onPress={() => workspace.onSelect('worktree')}
          />
          <Button
            label="Solo"
            systemImage={
              mode === 'in-place'
                ? 'largecircle.fill.circle'
                : // A mode the daemon would ignore isn't an option you can pick — say so instead
                  // of offering an empty ring that never fills.
                  inPlace === 'unsupported'
                  ? 'exclamationmark.triangle'
                  : 'circle'
            }
            onPress={() => workspace.onSelect('in-place')}
          />
        </Section>
      ) : null}
      {/* SwiftUI ControlGroup caps the compact icon row at 3 — a 4th item would spill to its own
          full-width row. A session's Close · Clear · Share is exactly the budget; a worker drops
          Clear and rides on two. */}
      <ControlGroup>
        <Button label={closeLabel} systemImage="trash" role="destructive" onPress={onClose} />
        {onClear ? <Button label="Clear" systemImage="eraser" onPress={onClear} /> : null}
        <Button label="Share" systemImage="square.and.arrow.up" onPress={onShare} />
      </ControlGroup>
    </Menu>
  );
}
