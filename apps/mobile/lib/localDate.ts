/**
 * The phone's own calendar date, which is the only thing that can key a journal day.
 *
 * `toISOString().slice(0, 10)` is the obvious way to write this and it is wrong: it
 * returns the *UTC* date, so east of Greenwich every late-evening capture files itself
 * under tomorrow, and west of it every early-morning one files under yesterday. Somebody
 * talking at 1am in Asia/Kolkata means "last night" and would get tomorrow's page.
 *
 * The server can't correct for this — only the device knows its offset — so it trusts what
 * the phone sends and merely checks the two agree to within a day.
 */
export function localDateOf(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** IANA zone name, recorded alongside a capture so a day spent travelling can be read back. */
export function currentTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
