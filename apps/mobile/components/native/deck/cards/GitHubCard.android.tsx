import { Image } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { CardShell } from '../CardShell';
import { GitHubContributionContent } from './GitHubContributionContent';
import { useGitHubCard } from '@/hooks/useGitHubCard';

export function GitHubCard() {
  const card = useGitHubCard();
  const { colorScheme } = useColorScheme();
  return (
    <CardShell
      icon={
        <Image
          source={
            colorScheme === 'dark'
              ? require('@/assets/images/github-mark-white.png')
              : require('@/assets/images/github-mark.png')
          }
          style={{ width: 16, height: 16, opacity: 0.62 }}
          resizeMode="contain"
        />
      }
      eyebrow="GitHub"
      spacing={8}
      trailing={card.query.data?.snapshot ? `@${card.query.data.snapshot.login}` : undefined}
      action={card.action}>
      <GitHubContributionContent key={card.query.scope} card={card} />
    </CardShell>
  );
}
