const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Presentation only: the original transcript remains the source of truth. */
export class StreamingText {
  text: string;
  visible: string;
  private pendingSince = 0;
  private budget = 0;

  constructor(text: string) { this.text = this.visible = text; }

  update(text: string, now: number) {
    if (text === this.text) return;
    if (!text.startsWith(this.text)) {
      this.visible = text;
      this.budget = 0;
    } else if (this.visible === this.text) this.pendingSince = now;
    this.text = text;
  }

  flush() { this.budget = 0; return this.visible = this.text; }

  advance(now: number, elapsed: number) {
    const pending = this.text.slice(this.visible.length);
    if (!pending) { this.budget = 0; return this.visible; }
    // New chunks must not keep postponing text already waiting to be shown.
    // Keep a short reveal, with a deadline measured from pending text, not arrival.
    if (now - this.pendingSince >= 80) return this.flush();
    this.budget += Math.max(160, pending.length / 0.05) * Math.min(elapsed, 64) / 1000;
    const limit = Math.floor(this.budget);
    let end = 0;
    for (const part of words.segment(pending)) {
      const boundary = part.index + part.segment.length;
      if (boundary > limit) break;
      if (boundary === pending.length && part.isWordLike && now - this.pendingSince < 40) break;
      end = boundary;
    }
    // Long URLs/code identifiers still advance, without splitting emoji or accents.
    if (!end && limit >= 24) {
      for (const part of graphemes.segment(pending)) {
        const boundary = part.index + part.segment.length;
        if (boundary > limit) break;
        end = boundary;
      }
    }
    this.budget -= end;
    this.visible += pending.slice(0, end);
    return this.visible;
  }
}
