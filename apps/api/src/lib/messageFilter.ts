// A local baseline for direct threats and targeted abuse. Reports cover contextual
// abuse this phrase filter cannot recognize; no message is sent to a third party.
const phrases = [
  'kill yourself', 'go kill yourself', 'i will kill you', 'i will rape you',
  'you should kill yourself', 'send me child porn',
  'nigger', 'niggers', 'faggot', 'faggots',
];

export function normalizeMessage(value: string): string {
  return value.normalize('NFKD').toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .replace(/(?<=\p{L})!(?=\p{L})/gu, 'i')
    .replace(/[013457@$]/g, c => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' })[c]!)
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function isObjectionableMessage(content: string): boolean {
  const normalized = ` ${normalizeMessage(content)} `;
  return phrases.some(phrase => new RegExp(` ${phrase.split(' ').join(' *')} `).test(normalized));
}
