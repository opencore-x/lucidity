import { View } from 'react-native';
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
      <GitHubContributionContent key={card.query.scope} card={card} />
      <View style={{ flex: 1 }} />
    </CardShell>
  );
}
