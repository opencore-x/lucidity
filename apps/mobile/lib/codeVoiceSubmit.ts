import type { AskMessage } from '../hooks/useLucidAsk';

export async function submitCodeDictation(text: string, host: {
  current(): boolean;
  submit(text: string): Promise<string | false>;
  preserve(text: string): Promise<void>;
  speak(requestId: string): void;
  failed(error: unknown): void;
}) {
  let requestId: string | false = false;
  let error: unknown;
  try {
    if (host.current()) requestId = await host.submit(text);
  } catch (failure) {
    error = failure;
  }
  if (requestId) {
    if (host.current()) host.speak(requestId);
  } else {
    await host.preserve(text);
    host.failed(error);
  }
}

export function spokenCodeReply(messages: AskMessage[], requestId: string | undefined): AskMessage | undefined {
  return requestId ? messages.findLast(message => !message.observed && message.role === 'lucid' && message.requestId === requestId) : undefined;
}
