import { CardShell } from '../CardShell';
import { CardStatement } from '../CardStatement';
import { useTodayCard } from '@/hooks/useTodayCard';

export function TodayCard() {
  const { statement, action } = useTodayCard();
  return (
    <CardShell icon="sun.max.fill" eyebrow="Today" action={action}>
      <CardStatement>{statement}</CardStatement>
    </CardShell>
  );
}
