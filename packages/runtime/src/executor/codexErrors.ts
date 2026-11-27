/** Codex forwards some upstream failures as the raw HTTP body. Show the sentence inside it. */
export function codexErrorText(message: string): string {
  const start = message.indexOf('{');
  if (start < 0) return message;
  let body: { message?: unknown; code?: unknown; error?: { message?: unknown; code?: unknown } };
  try {
    body = JSON.parse(message.slice(start));
  } catch {
    return message;
  }
  const inner = body.error?.message ?? body.message;
  if (typeof inner !== 'string' || !inner.trim()) return message;
  const prefix = message.slice(0, start).trim().replace(/:$/, '');
  const hint = (body.error?.code ?? body.code) === 'model_not_found'
    ? ' Choose another model in this conversation’s settings.'
    : '';
  return `${prefix ? `${prefix}: ` : ''}${inner.trim()}${hint}`;
}

/** Keeps the raw text as the cause so logs and provider-health checks still see it. */
export function codexTurnError(message: string): Error {
  const text = codexErrorText(message);
  return text === message ? new Error(message) : new Error(text, { cause: new Error(message) });
}
