import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import { Image, RNHostView } from '@expo/ui/swift-ui';
import { frame, opacity, resizable } from '@/lib/ui/modifiers';
import { useGitHubMarkUri } from '@/components/native/GitHubMark';
import { useColorScheme } from '@/hooks/useColorScheme';
import { CardShell } from '../CardShell';
import { GitHubContributionContent } from './GitHubContributionContent';
import { useGitHubCard } from '@/hooks/useGitHubCard';

export function GitHubCard() {
  const card = useGitHubCard();
  const tile = useDeckCardLayout();
  const { colorScheme } = useColorScheme();
  const markUri = useGitHubMarkUri(colorScheme, 'inline');
  return (
    <CardShell
      icon={
        markUri ? (
          <Image
            uiImage={markUri}
            modifiers={[resizable(), frame({ width: 16, height: 16 }), opacity(0.62)]}
          />
        ) : (
          'chevron.left.forwardslash.chevron.right'
        )
      }
      eyebrow="GitHub"
      spacing={8}
      trailing={card.query.data?.snapshot ? `@${card.query.data.snapshot.login}` : undefined}
      action={card.action}>
      <RNHostView matchContents={!tile}>
        <GitHubContributionContent key={card.query.scope} card={card} />
      </RNHostView>
    </CardShell>
  );
}
