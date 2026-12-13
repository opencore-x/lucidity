import { HOSTED_API_URL } from '@lucidity/shared';

const API_URL = process.env['LUCIDITY_API_URL'] || HOSTED_API_URL;

/**
 * Ask the API to nag about procurement requests that have stopped moving.
 *
 * Every other notification is a hook on a write. This one has to notice an
 * ABSENCE — nothing happened, for a week — so it can't be triggered by the thing
 * it's watching for, and something has to come along and look.
 *
 * That something is here rather than on the server because there is no scheduler
 * on the API side: Render runs a web service, not cron. The honest consequence is
 * that the nag depends on a daemon being up. For one org whose admin runs Lucid
 * on a Mac that's fine; if this ever needs to hold for orgs with nobody running a
 * daemon, it wants a real scheduled worker rather than a laptop.
 *
 * The sweep is idempotent and scoped server-side to the orgs this key's owner
 * belongs to, so running it twice, or from two machines, costs nothing.
 */
export async function sweepStaleRequests(apiKey: string): Promise<number> {
  try {
    const res = await fetch(`${API_URL}/api/requests/sweep-stale`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    });
    if (!res.ok) {
      console.error(`[sweep-stale] API answered ${res.status}`);
      return 0;
    }
    const body = (await res.json()) as { swept?: number };
    const swept = body.swept ?? 0;
    if (swept > 0) console.log(`[sweep-stale] nudged ${swept} stalled request(s)`);
    return swept;
  } catch (e) {
    // Best-effort by design. A missed sweep means a nag arrives tomorrow instead;
    // taking the daemon down over it would cost the chat, the briefing and the
    // room, all of which matter more.
    console.error('[sweep-stale] could not reach the API', e);
    return 0;
  }
}
