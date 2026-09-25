/**
 * Puts the names the app knows back into what speech recognition heard.
 *
 * Names are what recognition gets wrong, and Parakeet can't be told a vocabulary: "Neucleosoft"
 * arrives as "nucleus of". So a run of heard words is compared with each project, milestone and
 * organization name by how it sounds, and replaced when the two are one sound apart.
 *
 * Deliberately cautious, since a wrong swap changes what an instruction does, and tuned against
 * the instructions actually said to Fast mode. A name said right is never touched. Only names with
 * at least five consonant sounds are considered, and those with five must sound exactly alike;
 * longer ones may be one sound apart ("nucleus of" for "Neucleosoft"). The first sound must match
 * ("voice setting" is not "Vacation in goa"), a run never starts with a command word ("open cone"
 * is not "Pinecone"), and a run that could be two names is left alone.
 */

/** Consonant sounds in order, similar ones merged, vowels dropped: "nucleus of" is "nklsf". */
export function soundKey(words: string): string {
  return words
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/sch/g, 'sk')
    .replace(/[cs]h/g, 'x')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/v/g, 'f')
    .replace(/dg/g, 'j')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/^kn/, 'n')
    .replace(/^wr/, 'r')
    .replace(/[aeiouyhw]/g, '')
    .replace(/(.)\1+/g, '$1');
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length]!;
}

/** Words a name never starts with in speech: verbs and small words of the instruction around it. */
const NOT_A_START = new Set([
  'open', 'show', 'go', 'take', 'add', 'move', 'put', 'create', 'make', 'mark', 'set', 'the', 'a',
  'an', 'my', 'to', 'in', 'into', 'for', 'of', 'on', 'at', 'and', 'it', 'this', 'that', 'project',
  'projects', 'task', 'tasks', 'milestone', 'milestones', 'me', 'please',
]);

const MIN_SOUNDS = 5;
/** Names this long or longer may be one sound off. */
const FUZZY_SOUNDS = 6;

/** The name as it should read in text: no emoji or symbols, "neucleosoft/K5" as two words. */
const plain = (name: string) =>
  name.replace(/[/:_]/g, ' ').replace(/[^\p{L}\p{N}\s'&.-]/gu, '').replace(/\s+/g, ' ').trim();

export interface RepairedName {
  heard: string;
  name: string;
}

export function repairNames(text: string, names: readonly string[]): { text: string; repaired: RepairedName[] } {
  const known = [...new Set(names.map(plain).filter(Boolean))]
    .map((name) => ({ name, key: soundKey(name), words: name.split(' ').length }))
    .filter((n) => n.key.length >= MIN_SOUNDS);
  const exact = new Set(known.map((n) => n.name.toLowerCase()));
  const words = text.split(/\s+/).filter(Boolean);
  if (!known.length || !words.length) return { text, repaired: [] };

  const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  const out: string[] = [];
  const repaired: RepairedName[] = [];
  const longest = Math.max(...known.map((n) => n.words));
  for (let i = 0; i < words.length; ) {
    // A name said right: keep it as said, and don't let part of it start another match.
    const said = Array.from({ length: Math.min(longest, words.length - i) }, (_, k) => i + k + 1)
      .reverse()
      .find((end) => exact.has(words.slice(i, end).map(bare).join(' ')));
    if (said) {
      out.push(...words.slice(i, said));
      i = said;
      continue;
    }
    let best: { name: string; end: number; score: number; off: number } | null = null;
    let tied = false;
    if (!NOT_A_START.has(bare(words[i]!))) {
      for (const n of known) {
        for (let end = i + 1; end <= Math.min(words.length, i + n.words + 2); end++) {
          const key = soundKey(words.slice(i, end).map(bare).join(' '));
          if (!key || key[0] !== n.key[0]) continue;
          const score = distance(key, n.key);
          if (score > (n.key.length >= FUZZY_SOUNDS ? 1 : 0)) continue;
          // Closest in sound, then closest in length to the name, then the longer run: "nucleus of
          // procurement" is "neucleosoft/Procurement" before it is "Neucleosoft".
          const off = Math.abs(end - i - n.words);
          const better =
            !best || score < best.score || (score === best.score && (off < best.off || (off === best.off && end > best.end)));
          if (better) {
            best = { name: n.name, end, score, off };
            tied = false;
          } else if (score === best!.score && off === best!.off && end === best!.end && best!.name !== n.name) tied = true;
        }
      }
    }
    if (best && !tied) {
      // Keep the punctuation that ended the run: "nucleus of." reads "Neucleosoft.".
      const trailing = /[^\p{L}\p{N}]+$/u.exec(words[best.end - 1]!)?.[0] ?? '';
      repaired.push({ heard: words.slice(i, best.end).join(' '), name: best.name });
      out.push(best.name + trailing);
      i = best.end;
    } else {
      out.push(words[i]!);
      i++;
    }
  }
  return repaired.length ? { text: out.join(' '), repaired } : { text, repaired };
}
