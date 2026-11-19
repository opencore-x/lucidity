import { Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { useRepositoryRequestCount } from '@/hooks/useRepositoryRequestCount';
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
import type { SessionActionsProps } from './sessionActions';

// The types and the `allowInPlace` reading live in `sessionActions.ts` so the Android twin can
// share them rather than keep a second copy — see the note there. Re-exported so every call site
// keeps importing them from this module.
export {
  inPlaceSupportOf,
  type InPlaceSupport,
  type PrTarget,
} from './sessionActions';

/**
 * The controls for whatever chat you're standing in, on a glass FAB: where it works (#121), where
 * its code lives on GitHub, then a compact icon row of Close · Clear · Share. Everything here acts
 * on the thing on screen, and none of it is something you reach for often — which is why it isn't
 * in the way of switching sessions (that's <SessionMenu>, one circle up on the Code screen).
 *
 * One component serves both chats. On the Code screen it's the repo session's fab and carries the
 * full menu; on a worker's screen Clear resets context and Archive keeps the worktree recoverable.
 * Both use the same menu so their controls stay consistent.
 *
 * GitHub used to be a third fab of its own, an Octocat that turned yellow when the branch had an
 * open PR. Three stacked circles over a transcript is an Android idiom; iOS collapses this kind of
 * thing into one control with sections. The octocat survives as the Repository row's icon and the
 * yellow moved onto this fab's `ellipsis` — a template SF Symbol, so it tints at render time and
 * needs no pre-recolored asset. Yellow means the same thing on both fabs (this one and the session
 * switcher): something here wants you.
 */
export function SessionActionsMenu({
  machine,
  githubBase,
  githubMarkUri,
  prMarkUri,
  pr,
  onSettings,
  onShare,
  onClear,
  clearLabel = 'Clear',
  clearDisabled = false,
  onClose,
  closeLabel = 'Close',
}: SessionActionsProps) {
  const router = useRouter();
  const pendingRequests = useRepositoryRequestCount();
  const prNumber = pr?.number;
  const prOpen = prNumber != null;
  return (
    <Menu
      label={
        <Image
          systemName="ellipsis"
          size={FAB_ICON_SIZE}
          color={prOpen || pendingRequests > 0 ? YELLOW : ACCENT}
          modifiers={fabGlass(FAB_DIAMETER)}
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
      {onSettings ? (
        <Button label="Repo settings" systemImage="gearshape" onPress={onSettings} />
      ) : null}
      <Button label={`Repository requests${pendingRequests ? ` · ${pendingRequests}` : ''}`} systemImage="tray" onPress={() => router.push('/repository-requests')} />
      {/* Keep the compact icon row within SwiftUI's three-item limit. */}
      <ControlGroup>
        {onClose ? <Button label={closeLabel} systemImage="trash" role="destructive" onPress={onClose} /> : null}
        {onClear ? (
          <Button
            label={clearLabel}
            systemImage="eraser"
            onPress={onClear}
            modifiers={[disabled(clearDisabled)]}
          />
        ) : null}
        <Button label="Share" systemImage="square.and.arrow.up" onPress={onShare} />
      </ControlGroup>
    </Menu>
  );
}
