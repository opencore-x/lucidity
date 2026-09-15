import { RNHostView, Spacer } from '@expo/ui/swift-ui';
import { CardShell } from '../CardShell';
import { GitHubContributionContent } from './GitHubContributionContent';
import { useGitHubCard } from '@/hooks/useGitHubCard';

export function GitHubCard() {
  const card = useGitHubCard();
  return (
    <CardShell
      icon="chart.bar"
      eyebrow="GitHub"
      spacing={8}
      bottomPadding={28}
      trailing={card.query.data?.snapshot ? `@${card.query.data.snapshot.login}` : undefined}
      action={card.action}>
      <RNHostView matchContents>
        <GitHubContributionContent key={card.query.scope} card={card} />
      </RNHostView>
      <Spacer minLength={0} />
    </CardShell>
  );
}
