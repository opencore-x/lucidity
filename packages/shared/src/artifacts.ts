import { z } from 'zod';

export const ARTIFACT_MAX_BYTES = 100 * 1024 * 1024;
export const artifactPath = z.string().min(1).max(1024).refine(
  (path) => !path.includes('\\') && !/[\u0000-\u001f]/.test(path) &&
    path.split('/').every((part) => part.length > 0 && !part.startsWith('.')),
  'Expected a path inside the notes vault',
);

/** Content identity survives moves; the path is a hint for finding the saved copy. */
export const ArtifactSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  path: artifactPath,
  name: z.string().min(1).max(240).refine((name) => !/[\/\\\u0000-\u001f]/.test(name)),
  mediaType: z.string().min(1).max(100),
  size: z.number().int().nonnegative().max(ARTIFACT_MAX_BYTES),
  caption: z.string().max(1000).optional(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const ArtifactReceiptSchema = z.object({
  type: z.literal('lucidity.artifact'),
  artifact: ArtifactSchema,
});

/** Only called for successful results from Lucidity's attach_file tool. */
export function artifactFromToolResult(content: unknown): Artifact | undefined {
  if (typeof content === 'string' && content.length <= 5000) {
    try { return ArtifactReceiptSchema.parse(JSON.parse(content)).artifact; }
    catch { return undefined; }
  }
  const direct = ArtifactReceiptSchema.safeParse(content);
  if (direct.success) return direct.data.artifact;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block?.type !== 'text' || typeof block.text !== 'string' || block.text.length > 5000) continue;
      try {
        const result = ArtifactReceiptSchema.safeParse(JSON.parse(block.text));
        if (result.success) return result.data.artifact;
      } catch { /* Other text in a tool response is not an attachment. */ }
    }
  }
  return undefined;
}

export function withArtifact(artifacts: Artifact[] = [], artifact: Artifact): Artifact[] {
  return [...artifacts.filter((item) => item.id !== artifact.id), artifact];
}
