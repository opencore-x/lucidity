/**
 * Turn Lucid's markdown reply into plain text a TTS voice should actually SAY, and hand it
 * out one sentence at a time as the reply streams in (#291). Speaking the raw markdown would
 * read code fences, URLs, and asterisks aloud; speaking only on `onDone` would make voice
 * mode feel laggy. So we strip syntax and emit on sentence boundaries.
 */

/** Strip markdown/code/urls/emoji so the voice hears the answer, not the syntax. */
export function toSpeakable(md: string): string {
  let s = md;
  // Fenced code blocks — never read code aloud. Replace with a short spoken placeholder.
  s = s.replace(/```[\s\S]*?```/g, ' (code) ');
  // Inline code → its contents (usually a term worth saying), minus the backticks.
  s = s.replace(/`([^`]+)`/g, '$1');
  // Images / links → keep the link text, drop the target.
  s = s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Bare URLs → "a link" (reading a URL character by character is miserable).
  s = s.replace(/https?:\/\/\S+/g, ' a link ');
  // UUIDs read aloud are gibberish (and long — they bloat a chunk). Say "the ID" instead.
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' the ID ');
  // Headings, blockquotes, list bullets at line starts.
  s = s.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '');
  // Bold/italic/strikethrough markers.
  s = s.replace(/(\*\*|__|\*|_|~~)/g, '');
  // Table pipes.
  s = s.replace(/\|/g, ' ');
  // Emoji and other pictographs.
  s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F1E6}-\u{1F1FF}]/gu, '');
  // Collapse whitespace.
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

// Chunk sizing (chars). Kokoro plays chunks serially — synthesize one, then play it (pipelining
// dropped words on this executorch/audio-api stack), so per-chunk synth time IS the gap before the
// next sentence and the wait before the first word. Keeping chunks small keeps both small. A
// sentence at/under MAX stays whole (short lines don't get choppier); a longer one is sub-split at
// clause boundaries into pieces near TARGET. MIN stops us emitting tiny fragments. Tune by ear.
const TARGET_CHARS = 50;
const MAX_CHARS = 70;
const MIN_CHARS = 24;

// One clause of a sentence, ending at a boundary (kept attached): ; : em/en dash ,
const CLAUSE_SEGMENT = /[^;:—–,]+[;:—–,]*/g;

/** Break a sentence into clause segments, word-splitting any single segment still over MAX (a long
 *  comma-less run) so no atom is unbounded. */
function sentenceAtoms(sentence: string): string[] {
  const segs = sentence.match(CLAUSE_SEGMENT) ?? [sentence];
  const out: string[] = [];
  for (const seg of segs) {
    if (seg.length <= MAX_CHARS) {
      out.push(seg);
      continue;
    }
    let buf = '';
    for (const w of seg.split(/(\s+)/)) {
      if (buf && buf.length + w.length > TARGET_CHARS) {
        out.push(buf);
        buf = w;
      } else {
        buf += w;
      }
    }
    if (buf) out.push(buf);
  }
  return out;
}

/** Greedily pack clause segments into chunks near TARGET, never cutting below MIN. */
function packSegments(segments: string[]): string[] {
  const out: string[] = [];
  let buf = '';
  for (const seg of segments) {
    if (buf && buf.length + seg.length > TARGET_CHARS && buf.length >= MIN_CHARS) {
      out.push(buf);
      buf = seg;
    } else {
      buf += seg;
    }
  }
  if (buf) {
    if (out.length && buf.trim().length < MIN_CHARS) out[out.length - 1] += buf;
    else out.push(buf);
  }
  return out;
}

/**
 * Split already-speakable text into TTS chunks. Sentence-first (on `.!?`); a sentence at/under
 * MAX_CHARS stays whole, a longer one is sub-split at clause boundaries and packed to ~TARGET_CHARS.
 * Smaller chunks → smaller serial gaps between sentences and a faster first word, without dicing
 * short sentences into choppy fragments.
 */
export function splitIntoChunks(text: string): string[] {
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const out: string[] = [];
  for (const s of sentences) {
    const sentence = s.trim();
    if (!sentence) continue;
    if (sentence.length <= MAX_CHARS) out.push(sentence);
    else out.push(...packSegments(sentenceAtoms(sentence)));
  }
  return out.map((c) => c.trim()).filter(Boolean);
}

/** A `.`/`!`/`?` (optionally with a closing quote/paren) followed by whitespace or end. */
const SENTENCE_END = /[.!?]["')\]]?(?=\s|$)/g;

/**
 * Stateful splitter for a streaming reply. Feed it the growing RAW markdown each time it
 * changes; it returns any newly-completed, speakable sentences since the last call. Holds
 * back text inside an unclosed code fence (we don't know where it ends yet) so we never
 * speak half a code block.
 */
export class SentenceStreamer {
  private consumed = 0; // index into the raw text up to which we've already emitted

  /** New complete sentences (already run through `toSpeakable`, empties dropped). */
  push(raw: string): string[] {
    const out: string[] = [];
    // If we're currently inside an open code fence, wait for it to close before emitting
    // anything past it — otherwise a boundary inside the fence would leak code to the voice.
    if (oddFenceCount(raw.slice(this.consumed))) return out;

    SENTENCE_END.lastIndex = this.consumed;
    let m: RegExpExecArray | null;
    while ((m = SENTENCE_END.exec(raw))) {
      const end = m.index + m[0].length;
      const segment = raw.slice(this.consumed, end);
      // A fence opened inside this segment but hasn't closed — stop; emit it once closed.
      if (oddFenceCount(segment)) break;
      const spoken = toSpeakable(segment);
      if (spoken) out.push(...splitIntoChunks(spoken));
      this.consumed = end;
    }
    return out;
  }

  /** Whatever complete text is left after the stream ends — the last sentence usually has
   *  no trailing whitespace/boundary, so `push` never emitted it. Call once on `onDone`. */
  flush(raw: string): string[] {
    const rest = raw.slice(this.consumed);
    this.consumed = raw.length;
    const spoken = toSpeakable(rest);
    return spoken ? splitIntoChunks(spoken) : [];
  }
}

/** Is there an unclosed ``` fence in `s` (an odd number of fence markers)? */
function oddFenceCount(s: string): boolean {
  const matches = s.match(/```/g);
  return !!matches && matches.length % 2 === 1;
}
