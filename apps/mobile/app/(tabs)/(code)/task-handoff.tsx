import { useLocalSearchParams } from 'expo-router';
import { TaskHandoffScreen } from '@/components/TaskSheet/TaskHandoffScreen';

export default function TaskHandoffRoute() {
  const { taskId } = useLocalSearchParams<{ taskId: string }>();
  return <TaskHandoffScreen key={taskId} taskId={taskId ?? ''} />;
}
