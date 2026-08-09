/**
 * Did they just ask Lucid to raise a procurement ticket?
 *
 * "Raise a ticket for 4 LED bulbs for K32C" should open the card prefilled, not
 * become a chat turn. This decides which, locally, before anything is sent — so it
 * works with the Mac asleep, and so the card appears in the same second you stop
 * talking rather than after a round trip.
 *
 * Deliberately narrow. A false positive is much worse than a miss: it hijacks
 * something you meant to say to Lucid and puts a form in front of you instead. So
 * it requires an explicit verb about raising/ordering AND a request-shaped noun,
 * and it ignores anything that merely mentions the words.
 */

export type RequestIntent = {
  /** What's left after the opener — feed this to `parseRequest`. */
  remainder: string;
};

/**
 * Each needs a verb of asking and a noun that means "a procurement request".
 * "Order some bolts" counts on its own because the verb alone is unambiguous.
 */
const PATTERNS: RegExp[] = [
  // raise / create / open / file / put in / log a (procurement) ticket|request for X
  /^(?:hey\s+lucid[,\s]+)?(?:can\s+you\s+|please\s+)?(?:raise|create|open|file|log|put\s+in|make)\s+(?:a|an|another)?\s*(?:new\s+)?(?:procurement\s+)?(?:ticket|request|requisition|order)\s+(?:for|to\s+get)\s+(.+)$/i,
  // I need to order / request / buy X
  /^(?:hey\s+lucid[,\s]+)?(?:i\s+)?need\s+to\s+(?:order|request|buy|procure)\s+(.+)$/i,
  // order / buy me X   — the verb alone is unambiguous
  /^(?:hey\s+lucid[,\s]+)?(?:can\s+you\s+|please\s+)?(?:order|procure)\s+(?:me\s+)?(.+)$/i,
  // procurement request for X
  /^(?:hey\s+lucid[,\s]+)?(?:new\s+)?procurement(?:\s+request)?\s*(?::|for)\s+(.+)$/i,
];

/**
 * Phrases that use the same words but aren't asking for anything. Checked first,
 * because "I need to order the list by date" matching the order pattern would be
 * exactly the hijack this is trying not to do.
 */
const NOT_A_REQUEST: RegExp[] = [
  /\border\s+(?:the\s+)?(?:list|tasks|results|them|these|it)\b/i,
  /\bin\s+order\s+to\b/i,
  /\b(?:how|what|where|when|why|who)\b.*\b(?:ticket|request|procurement)\b/i,
  /\b(?:show|list|find|search|open)\s+(?:me\s+)?(?:the\s+|my\s+|all\s+)?(?:tickets|requests)\b/i,
];

export function detectRequestIntent(spoken: string): RequestIntent | null {
  const text = spoken.trim().replace(/\s+/g, ' ');
  if (!text) return null;

  for (const veto of NOT_A_REQUEST) {
    if (veto.test(text)) return null;
  }

  for (const pattern of PATTERNS) {
    const match = pattern.exec(text);
    const remainder = match?.[1]?.trim();
    // A bare "raise a ticket" with nothing after it is a request to open the card,
    // but there's nothing to prefill — still worth catching, with an empty card.
    if (match) return { remainder: remainder ?? '' };
  }

  // "raise a ticket" / "new request", full stop.
  if (
    /^(?:hey\s+lucid[,\s]+)?(?:can\s+you\s+|please\s+)?(?:raise|create|open|file|start)\s+(?:a|an)?\s*(?:new\s+)?(?:procurement\s+)?(?:ticket|request)$/i.test(
      text,
    )
  ) {
    return { remainder: '' };
  }

  return null;
}
