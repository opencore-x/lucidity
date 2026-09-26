import type { RecurringReminder } from './recurrence.js';

type RelativeReminder = { rule: RecurringReminder } | { error: string };
const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const number = (word: string) => NUMBERS[word] ?? Number(word);
const NEED_TIME = 'Include a clock time, for example “the day before at 10pm”.';
const COUNT_WORD = '(?:\\d+|a|an|and|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|point|half|quarter)';
const COMPOUND_COUNT = new RegExp(`\\b${COUNT_WORD}(?:[ -]+${COUNT_WORD})+ (?:days?|weeks?) before\\b`);

/** Null is an absolute reminder. An incomplete relative phrase must never fall back to today. */
export function readRelativeReminder(text: string): RelativeReminder | null {
  const words = text.toLowerCase().replace(/\b([ap])\.?\s*m\.?/g, '$1m')
    .replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
  // Do not read just the final word of “twenty one days” as a one-day offset.
  if (COMPOUND_COUNT.test(words)) return { error: 'Use digits for the number of whole days, for example “21 days before at 10pm”.' };
  if (/\b(?:minutes?|hours?|months?|years?) before\b|\b(?:days?|weeks?) (?:after|earlier|prior)\b|(?:-\d+|\d+\.\d+) (?:days?|weeks?) before\b/.test(words)) {
    return { error: 'Use whole calendar days before the due date, for example “the day before at 10pm”.' };
  }
  const cue = /\b(?:(?:(?:the|a|one|\d+) )?days? before|(?:\w+ )?(?:days?|weeks?) before|the same day|on (?:the )?due (?:day|date))\b/.exec(words);
  if (!cue) return null;
  const phrase = words.slice(cue.index).replace(/\s+(?:each time|every time|for every occurrence)$/, '');
  const match = /^(?:((?:(?:the|a|one|\d+) )?day before)|((?:\w+) days? before)|((?:(?:the|a|one|\d+|\w+) )?weeks? before)|(the same day|on (?:the )?due (?:day|date)))(?: at (.+))?$/.exec(phrase);
  if (!match) return { error: NEED_TIME };
  let daysBefore = 0;
  if (match[1]) daysBefore = number(match[1].split(' ')[0]!.replace(/^(?:the|day)$/, 'one'));
  else if (match[2]) daysBefore = number(match[2].split(' ')[0]!);
  else if (match[3]) daysBefore = 7 * number(match[3].split(' ')[0]!.replace(/^(?:the|week)$/, 'one'));
  if (!Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 31) return { error: 'Choose a reminder from the same day to 31 days before.' };
  const clock = match[5];
  if (!clock) return { error: NEED_TIME };
  let hour: number;
  let minute = 0;
  if (clock === 'noon') hour = 12;
  else if (clock === 'midnight') hour = 0;
  else {
    const time = /^(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::([0-5]\d))?\s*(am|pm)?$/.exec(clock);
    if (!time) return { error: NEED_TIME };
    hour = number(time[1]!);
    minute = Number(time[2] ?? 0);
    if (time[3]) {
      if (hour < 1 || hour > 12) return { error: NEED_TIME };
      hour = hour % 12 + (time[3] === 'pm' ? 12 : 0);
    } else if (time[2] === undefined || hour > 23) return { error: 'Say AM or PM, or use a 24-hour time such as 22:00.' };
  }
  return { rule: { daysBefore, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` } };
}

export function relativeReminderLabel(rule: RecurringReminder): string {
  const day = rule.daysBefore === 0 ? 'the same day' : rule.daysBefore === 1 ? 'the day before' : `${rule.daysBefore} days before`;
  return `${day} at ${rule.time}, every occurrence`;
}
