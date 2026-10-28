export const person = { userId: '01900000-0000-7000-8000-0000000000a2', handle: 'sam', name: 'Sam' };
let blocked = false;
let connected = true;
let failed = false;
let attemptedReport: string | undefined;
export function reset() { blocked = false; connected = true; failed = false; attemptedReport = undefined; }
export async function apiClient<T>(path: string, options: RequestInit = {}): Promise<T> {
  await new Promise(resolve => setTimeout(resolve, 250));
  if (path.includes('/content/')) {
    if (path.endsWith('b3')) throw new Error('Content not found or no longer available.');
    return { userId: path.includes('/profile/') ? person.userId : null, evidence: 'Synthetic reported content' } as T;
  }
  if (path.endsWith('/reports') || path.endsWith('/content-reports')) {
    const input = JSON.parse(options.body as string);
    if (!failed) {
      failed = true; attemptedReport = input.id;
      throw new Error('Connection interrupted. Your report is still here. Try again.');
    }
    if (input.id !== attemptedReport) throw new Error('Retry lost its report ID.');
    return { id: input.id, status: 'open' } as T;
  }
  if (path.endsWith('/blocks')) return (blocked ? [person] : []) as T;
  if (options.method === 'PUT') { blocked = true; connected = false; }
  if (options.method === 'DELETE') blocked = false;
  return { blockedByMe: blocked, canMessage: connected && !blocked } as T;
}
