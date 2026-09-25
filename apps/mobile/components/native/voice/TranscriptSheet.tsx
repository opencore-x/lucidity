import { stoppableTurn } from '@/lib/chat-transcript';
import * as React from 'react';
import { Host, BottomSheet, Group } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  presentationDetents,
  presentationDragIndicator,
} from '@/lib/ui/modifiers';
import { ChatSurface } from '../lucidChat';
import { useLucid } from '@/hooks/useLucidAsk';
import { useTranscriptSheetStore } from '@/stores/transcriptSheetStore';
import { useColorScheme } from '@/hooks/useColorScheme';

const EMPTY_MESSAGES: never[] = [];

/**
 * The read-only transcript for the global voice overlay (#326).
 *
 * Voice is the input surface now, so this exists purely to be read — no composer, no keyboard.
 * That's what lets it be a sheet at all: a text field inside a detented sheet forces it to `large`
 * the moment the keyboard appears, which would have made the sheet a full screen in disguise.
 *
 * A SwiftUI `BottomSheet` presented from a zero-size `Host`, matching `GlobalModelSheet` — that
 * presents at window level and is guaranteed above the native tab bar, which a plain RN view is
 * not. `isPresented` is state-driven and never poked through a ref, per the app's sheet convention.
 */
export function TranscriptSheet() {
  const isPresented = useTranscriptSheetStore((s) => s.open);
  const closeSheet = useTranscriptSheetStore((s) => s.close);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const { sessions, setViewing } = useLucid();
  const messages = sessions[''] ?? EMPTY_MESSAGES;
  const sending = !!stoppableTurn(messages);

  /**
   * The Ask screen used to do this from `useFocusEffect`, and it was the ONLY caller of
   * `setViewing('')`. Without it here a finished turn stays in `needsAttention` forever and the
   * tab bar accessory never clears its green check.
   */
  React.useEffect(() => {
    if (!isPresented) return;
    setViewing('');
    return () => setViewing(null);
  }, [isPresented, setViewing]);

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(open) => {
          if (!open) closeSheet();
        }}>
        <Group
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
            presentationDetents(['medium', 'large']),
            presentationDragIndicator('visible'),
            padding({ top: 8 }),
          ]}>
          <ChatSurface
            readOnly
            messages={messages}
            emptyHint="Nothing yet — tap the waveform and talk to Lucid."
            sending={sending}
            scheme={scheme}
            dark={scheme === 'dark'}
          />
        </Group>
      </BottomSheet>
    </Host>
  );
}
