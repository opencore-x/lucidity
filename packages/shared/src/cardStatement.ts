import { z } from 'zod';

/** Semantic names only; the app owns glyphs, colors, typography, and layout. */
export const CARD_SYMBOL_NAMES = [
  'sun',
  'clock',
  'check',
  'sparkles',
  'arrow',
  'flag',
  'heart',
  'bolt',
] as const;
export type CardSymbol = (typeof CARD_SYMBOL_NAMES)[number];

export const CardStatementSegmentSchema = z.union([
  z
    .object({
      text: z.string().min(1).max(2000),
      emphasis: z.boolean().optional(),
    })
    .strict(),
  z.object({ symbol: z.enum(CARD_SYMBOL_NAMES) }).strict(),
]);
export type CardStatementSegment = z.infer<typeof CardStatementSegmentSchema>;
export interface StyledCardStatement {
  /** The complete sentence for accessibility and clients without rich text support. */
  text: string;
  segments: CardStatementSegment[];
}

const SegmentsSchema = z.array(CardStatementSegmentSchema).min(1).max(64);

/** Styling is optional: malformed or mismatched runs must never replace a readable card. */
export function validatedCardSegments(
  text: string,
  value: unknown,
): CardStatementSegment[] | undefined {
  if (value == null) return undefined;
  const result = SegmentsSchema.safeParse(value);
  if (!result.success) return undefined;
  const segments = result.data;
  if (segments.filter((segment) => 'symbol' in segment).length > 2)
    return undefined;
  const plain = segments
    .map((segment) => ('text' in segment ? segment.text : ''))
    .join('');
  return plain.trim() && plain === text ? segments : undefined;
}
