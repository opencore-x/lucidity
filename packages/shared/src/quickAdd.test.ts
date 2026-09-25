import test from 'node:test';
import assert from 'node:assert/strict';
import { completeProject, parseQuickAdd, projectSuggestions, stripQuickAdd, type QuickAddToken, spokenTimes } from './quickAdd.js';

const IST = 'Asia/Kolkata';
// Wednesday 23 September 2026, 17:30 in India.
const WED_EVENING = new Date('2026-09-23T12:00:00Z');
const projects = [
  { id: 'p-health', name: 'Health', key: 'HLTH' },
  { id: 'p-home', name: 'Home chores', key: 'HOME' },
  { id: 'p-sunday', name: 'Sunday School', key: null },
];

const parse = (text: string, now = WED_EVENING, extra: Partial<Parameters<typeof parseQuickAdd>[1]> = {}) =>
  parseQuickAdd(text, { now, timeZone: IST, projects, ...extra });
const dateOf = (tokens: QuickAddToken[]) => {
  const t = tokens.find((x) => x.kind === 'date');
  if (!t || t.kind !== 'date') return null;
  const d = `${t.date.year}-${String(t.date.month).padStart(2, '0')}-${String(t.date.day).padStart(2, '0')}`;
  return t.time ? `${d} ${String(t.time.hour).padStart(2, '0')}:${String(t.time.minute).padStart(2, '0')}` : d;
};

test('weekdays, tomorrow and explicit times resolve against the capture day', () => {
  assert.equal(dateOf(parse('Walk Sunday at 6 pm')), '2026-09-27 18:00');
  assert.equal(dateOf(parse('Gym tomorrow 9am')), '2026-09-24 09:00');
  assert.equal(dateOf(parse('Call mom at 6.30 pm tomorrow')), '2026-09-24 18:30');
  assert.equal(dateOf(parse('Standup at 18:00')), '2026-09-23 18:00');
  assert.equal(dateOf(parse('Renew passport in 3 days')), '2026-09-26');
});

test('a bare hour defaults to evening for 1-7 and morning for 8-11', () => {
  assert.equal(dateOf(parse('Call dad tomorrow at 6')), '2026-09-24 18:00');
  assert.equal(dateOf(parse('Dentist tomorrow at 9')), '2026-09-24 09:00');
});

test('dates roll by calendar day, never a year early or late', () => {
  const nov13Afternoon = new Date('2026-11-13T09:30:00Z');
  assert.equal(dateOf(parse('File taxes, due 13 Nov', nov13Afternoon)), '2026-11-13');
  assert.equal(dateOf(parse('Renew visa Jan 5')), '2027-01-05');
  // Sunday evening: "Sunday" is today, "Sunday at 6 pm" has passed so it means next week.
  const sundayEvening = new Date('2026-09-27T13:30:00Z');
  assert.equal(dateOf(parse('Walk Sunday', sundayEvening)), '2026-09-27');
  assert.equal(dateOf(parse('Walk Sunday at 6 pm', sundayEvening)), '2026-10-04 18:00');
  // A clock time that has already passed today means tomorrow.
  const at1930 = new Date('2026-09-23T14:00:00Z');
  assert.equal(dateOf(parse('Standup at 6 pm', at1930)), '2026-09-24 18:00');
});

test('ambiguous, repeating and past phrases stay plain text', () => {
  assert.equal(dateOf(parse('Dentist 03/04')), null);
  assert.equal(dateOf(parse('Water plants every Monday')), null);
  assert.equal(dateOf(parse('Pay rent yesterday')), null);
  assert.equal(dateOf(parse('Buy 2.5 kg rice')), null);
  assert.equal(dateOf(parse('Buy 2.5 kg rice tomorrow')), '2026-09-24');
});

test('words that only look like dates stay in the title', () => {
  for (const text of ['Buy sun cream', 'Sat exam prep', 'Wed invitations', 'Plan the march',
    'Buy March of the Penguins DVD', 'Monday.com setup', 'Morning run', 'in March'])
    assert.equal(dateOf(parse(text)), null, text);
  // Spelled out or given a time, the same words are dates.
  assert.equal(dateOf(parse('Call mom sun 5pm')), '2026-09-27 17:00');
  assert.equal(dateOf(parse('Buy sun cream Sunday')), '2026-09-27');
  assert.equal(dateOf(parse('Gym tomorrow morning')), '2026-09-24');
  assert.equal(dateOf(parse('Taxes due march 3')), '2027-03-03');
});

test('#project matches names and keys, longest first, and #12 stays a task reference', () => {
  const byName = parse('Book dentist #health');
  assert.deepEqual(byName.map((t) => [t.kind, t.text]), [['project', '#health']]);
  assert.equal(byName[0]!.kind === 'project' && byName[0]!.projectId, 'p-health');
  assert.equal(parse('Vacuum #home chores tomorrow').find((t) => t.kind === 'project')?.text, '#home chores');
  assert.equal(parse('Vacuum #HOME').find((t) => t.kind === 'project')?.text, '#HOME');
  assert.deepEqual(parse('Follow up on #12'), []);
  assert.deepEqual(parse('Ship it#health'), []);
  // A project name containing a weekday is a project, not a date.
  const school = parse('Plan lessons #Sunday School');
  assert.deepEqual(school.map((t) => t.kind), ['project']);
});

test('a project named exactly what was typed beats another project\'s key', () => {
  const clash = [{ id: 'p-ops', name: 'Ops', key: null }, { id: 'p-operations', name: 'Operations', key: 'OPS' }];
  const [token] = parse('Rotate keys #Ops', WED_EVENING, { projects: clash });
  assert.equal(token?.kind === 'project' && token.projectId, 'p-ops');
});

test('keep-as-text dismissals are respected per phrase', () => {
  const tokens = parse('Walk Sunday at 6 pm #health');
  const ignore = tokens.map((t) => t.key);
  assert.deepEqual(parse('Walk Sunday at 6 pm #health', WED_EVENING, { ignore }), []);
  assert.equal(parse('Walk Sunday at 6 pm #health', WED_EVENING, { dates: false }).length, 1);
});

test('recognised words come out of the title, with their prepositions', () => {
  const strip = (text: string) => stripQuickAdd(text, parse(text));
  assert.equal(strip('Walk on Sunday at 6 pm #health'), 'Walk');
  assert.equal(strip('File taxes, due 13 Nov'), 'File taxes');
  assert.equal(strip('Call mom tomorrow, bring cake'), 'Call mom, bring cake');
  assert.equal(strip('Watch Piku with Preeti'), 'Watch Piku with Preeti');
  // Nothing would be left, so the words stay.
  assert.equal(strip('Tomorrow'), 'Tomorrow');
});

test('# suggestions follow the fragment at the end and close once it is finished', () => {
  assert.deepEqual(projectSuggestions('Vacuum #ho', projects)?.projects.map((p) => p.id), ['p-home']);
  assert.deepEqual(projectSuggestions('Vacuum #', projects)?.projects.length, 3);
  assert.equal(projectSuggestions('Vacuum #home chores ', projects), null);
  assert.equal(projectSuggestions('Follow up #12', projects), null);
  assert.equal(projectSuggestions('Vacuum #xyz', projects), null);
  assert.equal(projectSuggestions('Vacuum #health', projects), null);
  const s = projectSuggestions('Vacuum #ho', projects)!;
  assert.equal(completeProject('Vacuum #ho', s.start, s.projects[0]!), 'Vacuum #Home chores ');
});

test('a rewritten date phrase parses back to exactly the chosen date and time', async () => {
  const { datePhrase, replaceToken } = await import('./quickAdd.js');
  const cases: Array<[number, number, number, { hour: number; minute: number } | null]> = [
    [2026, 9, 23, { hour: 21, minute: 0 }], // later today
    [2026, 9, 24, null], [2026, 9, 24, { hour: 9, minute: 30 }],
    [2026, 9, 28, { hour: 18, minute: 0 }], [2026, 9, 29, null], [2026, 9, 29, { hour: 0, minute: 15 }],
    [2026, 10, 4, { hour: 12, minute: 0 }], [2026, 11, 13, null], [2027, 1, 5, { hour: 7, minute: 5 }],
  ];
  for (const [year, month, day, time] of cases) {
    const phrase = datePhrase({ year, month, day }, time, { now: WED_EVENING, timeZone: IST });
    const text = replaceToken('Walk Sunday at 6 pm', parse('Walk Sunday at 6 pm')[0]!, phrase);
    const got = dateOf(parse(text));
    const want = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` +
      (time ? ` ${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}` : '');
    assert.equal(got, want, `${phrase} → ${text}`);
  }
  assert.equal(datePhrase({ year: 2026, month: 9, day: 28 }, { hour: 18, minute: 0 }, { now: WED_EVENING, timeZone: IST }), 'Monday at 6pm');
});

test('spoken times become digits only where they are certainly times', () => {
  for (const [said, typed] of [
    ['go for a movie on monday six pm', 'go for a movie on monday 6 pm'],
    ['go for a movie on monday at six', 'go for a movie on monday at 6'],
    ['call mom tomorrow at half past five', 'call mom tomorrow at 5:30'],
    ['dentist next friday at ten thirty', 'dentist next friday at 10:30'],
    ['standup tomorrow at quarter to ten', 'standup tomorrow at 9:45'],
    ['quarter to one', '12:45'],
    ['gym at seven o clock', 'gym at 7:00'],
    ['dinner six thirty p.m.', 'dinner 6:30 p.m.'],
    ['buy six eggs tomorrow', 'buy six eggs tomorrow'],
    ['table for six', 'table for six'],
    ['at 6 tomorrow', 'at 6 tomorrow'],
  ] as const) assert.equal(spokenTimes(said), typed, said);
});
