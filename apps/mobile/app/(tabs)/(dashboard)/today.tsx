import { DayPlanningScreen } from '@/components/day-planning/screen';
import DueTasksScreen from './due-today';

export default function TodayScreen() {
  return <DayPlanningScreen legacyFallback={<DueTasksScreen />} />;
}
