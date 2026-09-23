import { useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { Host, List, Section, Text, Button, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, listSectionMargins, listStyle, padding } from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';

function GuideStep({ title, children }: { title: string; children: string }) {
  return (
    <VStack alignment="leading" spacing={6} modifiers={[padding({ vertical: 4 })]}>
      <Text modifiers={[font({ weight: 'semibold' })]}>{title}</Text>
      <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
        {children}
      </Text>
    </VStack>
  );
}

export default function AppleWatchSettings() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const { width } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const gutter = largeScreen ? Math.max(0, (width - READABLE_CONTENT_WIDTH) / 2) : 0;

  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}>
      <List modifiers={[listStyle('insetGrouped'), padding({ horizontal: gutter })]}>
        <Section
          modifiers={[
            listSectionMargins({
              length: LARGE_TITLE_CONTENT_GAP,
              edges: 'top',
            }),
          ]}>
          <VStack alignment="leading" spacing={8} modifiers={[padding({ vertical: 8 })]}>
            <Text modifiers={[font({ size: 22, weight: 'semibold' })]}>
              Capture a thought from your wrist.
            </Text>
            <Text>
              Record a task or ask Lucid on Apple Watch. Your connected computer turns your words
              into action, and the result appears on your Watch.
            </Text>
          </VStack>
        </Section>

        <Section
          title="Get started"
          footer={
            <Text>
              Requires watchOS 10 or later and Lucidity running on your connected computer.
            </Text>
          }>
          <GuideStep title="1. Install on your Watch">
            Open the Watch app on your iPhone → My Watch → Available Apps, then tap Install beside
            Lucidity. If it is already installed, open Lucidity on your Watch.
          </GuideStep>
          <GuideStep title="2. Connect Lucidity">
            Sign in to Lucidity on this iPhone and connect your computer below. Keep your iPhone and
            Watch nearby, then open Lucidity on your Watch to finish setup.
          </GuideStep>
          <GuideStep title="3. Say what you need">
            Tap Record, speak your instruction, then stop and send. Check Recent captures for
            progress and the result. Recordings waiting for a connection stay saved on your Watch.
          </GuideStep>
          <Button onPress={() => router.push('/connect-computer')}>
            <Text>Connect a computer</Text>
          </Button>
        </Section>

        <Section title="One tap from your watch face">
          <GuideStep title="Add the Lucidity complication">
            Touch and hold your watch face → Edit → Complications. Choose a supported slot, then
            select Lucidity. Tap it to open the recorder whenever a thought strikes.
          </GuideStep>
        </Section>

        <Section
          title="Need to reconnect?"
          footer={
            <Text>
              After changing computers, use Reconnect Watch capture in Computer settings, then open
              Lucidity on your Watch. Earlier recordings stay with their original connection.
            </Text>
          }>
          <Button onPress={() => router.push('/lucid-daemon')}>
            <Text>Computer settings</Text>
          </Button>
        </Section>
      </List>
    </Host>
  );
}
