import * as React from 'react';
import { Alert } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AI_CONSENT_DISCLOSURE } from '@lucidity/shared';
import { aiConsentApi } from '@/api/ai-consent';

/**
 * Shows what is sent and to whom, and records the answer either way so the question
 * is asked once. Resolves true only when the person allowed it and the server has it.
 */
export function askAiConsent(): Promise<boolean> {
  return new Promise((resolve) => {
    const answer = (granted: boolean) => {
      aiConsentApi.set(granted).then((saved) => resolve(saved.granted === true), () => resolve(false));
    };
    Alert.alert(AI_CONSENT_DISCLOSURE.title, AI_CONSENT_DISCLOSURE.body, [
      { text: AI_CONSENT_DISCLOSURE.decline, style: 'cancel', onPress: () => answer(false) },
      { text: AI_CONSENT_DISCLOSURE.allow, onPress: () => answer(true) },
    ], { cancelable: false });
  });
}

export function useAiConsent() {
  const { userId } = useAuth();
  const cache = useQueryClient();
  const key = ['ai-consent', userId] as const;
  const query = useQuery({ queryKey: key, queryFn: aiConsentApi.get, enabled: !!userId });
  const save = useMutation({
    mutationFn: aiConsentApi.set,
    onSuccess: (saved) => cache.setQueryData(key, saved),
  });
  return { ...query, save };
}

/**
 * Asks once, the first time an account that has AI features opens the app without
 * having answered. Nothing is sent before the answer: the server holds every AI
 * request until consent is on record. `ready` keeps it off the welcome and invite screens.
 */
export function useAiConsentPrompt(ready: boolean) {
  const { userId } = useAuth();
  const cache = useQueryClient();
  const { data } = useAiConsent();
  const asked = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!ready || !userId || !data?.available || data.granted !== null || asked.current === userId) return;
    asked.current = userId;
    void askAiConsent().then(() => cache.invalidateQueries({ queryKey: ['ai-consent', userId] }));
  }, [ready, userId, data, cache]);
}
