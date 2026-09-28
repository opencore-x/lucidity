import { DayPlanningScreen } from '@/components/day-planning/screen';
import DashboardScreen from './deck';

export default function HomeScreen() {
  return <DayPlanningScreen legacyFallback={<DashboardScreen />} />;
}
