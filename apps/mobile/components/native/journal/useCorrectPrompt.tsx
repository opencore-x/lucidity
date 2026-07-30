import * as React from 'react';
import { useRouter } from 'expo-router';

interface Correctable {
  id: string;
}

/**
 * Opening the "fix the words" editor for a capture.
 *
 * Shared by both journal screens rather than living on one. It was only on the day screen at
 * first, which put the fix everywhere except today — and today is exactly when you notice
 * that Whisper wrote "Nucleosoft", because you were there an hour ago.
 *
 * It was an `Alert.prompt` before that, which read fine and failed the moment it was driven:
 * an alert's field is a single line, so a two-minute capture opened scrolled to its own tail
 * with no way to reach the rest. Captures run to a couple of thousand characters by design,
 * so the editor is a screen.
 */
export function useCorrectPrompt(localDate: string) {
  const router = useRouter();
  return React.useCallback(
    (segment: Correctable) => {
      router.push({
        pathname: '/journal/fix/[segmentId]',
        params: { segmentId: segment.id, date: localDate },
      });
    },
    [router, localDate],
  );
}
