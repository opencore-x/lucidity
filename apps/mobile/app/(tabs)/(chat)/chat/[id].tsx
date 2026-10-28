import { useRNBarReserve } from '@/components/tabbar/chrome';
import ThreadScreen from '@/components/chat/thread-screen';

export default function ConversationRoute() {
  const bottomInset = useRNBarReserve();
  return <ThreadScreen bottomInset={bottomInset} />;
}
