/**
 * Outbound email, which today means exactly one thing: an organization invite for
 * someone who hasn't got a Lucidity account yet.
 *
 * Everything else that tells people things is the in-app feed plus APNs. Email is
 * here because an invite is the one message whose recipient is, by definition, not
 * a user — there is nowhere else to reach them.
 *
 * **Absent is a supported state.** With no `RESEND_API_KEY` the API starts
 * normally and `sendEmail` reports `not-configured`, so a checkout without the key
 * runs and tests pass; the invite route says email isn't set up rather than dying
 * at send time. That matters because the key is a real credential and most people
 * working on this repo won't have one.
 */

const API_KEY = process.env['RESEND_API_KEY'];
const FROM = process.env['RESEND_FROM'] ?? 'Lucidity <invites@lucidity.my>';

/**
 * Where an invite link points.
 *
 * Cannot be inferred from the request: the invite email is the one thing a
 * recipient sees BEFORE they have the app, so a link built from a local API host
 * is a link to nowhere. Explicit, or it silently ships localhost.
 *
 * Defaults to the API's own host rather than the apex, because the API is what
 * serves `/invite/:token` (see `routes/inviteLanding.ts`) and the apex has nothing
 * behind it. Point this at `https://lucidity.my` once that host serves the page and
 * carries an `apple-app-site-association` — at which point the same URL becomes a
 * universal link and opens the app without the hop.
 */
export const APP_URL = process.env['APP_URL'] ?? 'https://api.lucidity.my';

export type SendResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'not-configured' }
  | { ok: false; reason: 'failed'; message: string };

/** Whether email can be sent at all. Routes check this to answer honestly up front. */
export function emailConfigured(): boolean {
  return Boolean(API_KEY);
}

/**
 * Send one message. Never throws — a failed send is a value, because the thing that
 * prompted it (a membership row, an invite token) has usually already been written
 * and rolling that back because a mail server was slow would be the tail wagging
 * the dog. The caller decides what to tell the person.
 */
export async function sendEmail(input: {
  to: string;
  subject: string;
  /** Plain text. HTML can come later; an invite is three lines and a link. */
  text: string;
}): Promise<SendResult> {
  if (!API_KEY) return { ok: false, reason: 'not-configured' };

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: FROM,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // 403 here is nearly always the From domain not being verified in Resend,
      // which is worth saying plainly — it reads as an auth problem otherwise.
      const hint =
        res.status === 403
          ? ` (is ${FROM.replace(/.*<|>.*/g, '')}'s domain verified in Resend?)`
          : '';
      return { ok: false, reason: 'failed', message: `Resend ${res.status}${hint}: ${body}` };
    }

    const json = (await res.json()) as { id?: string };
    return { ok: true, id: json.id ?? '' };
  } catch (e) {
    return {
      ok: false,
      reason: 'failed',
      message: e instanceof Error ? e.message : String(e),
    };
  }
}
