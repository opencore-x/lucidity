import { verified } from './clerk';
let failed = false;
const json = (body: unknown, options?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...options,
    headers: { 'Content-Type': 'application/json' },
  });
export async function apiFetch(_path: string, options: RequestInit = {}) {
  if (options.method !== 'POST')
    return json({
      email: 'alex@example.test',
      userId: '01900000-0000-7000-8000-0000000000a1',
    });
  if (!verified)
    return json({ code: 'REVERIFICATION_REQUIRED' }, { status: 403 });
  if (!failed) {
    failed = true;
    return json(
      { error: 'Your account could not be deleted. Please try again.' },
      { status: 503 },
    );
  }
  return json({ status: 'accepted' }, { status: 202 });
}
