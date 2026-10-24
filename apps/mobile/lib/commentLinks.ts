import { commentMentionTokens, type Comment } from '@lucidity/shared';

/** Only server-resolved mentions become links; unknown @words stay plain text. */
export function commentMarkup(comment: Comment): string {
  let content = comment.content;
  for (const token of commentMentionTokens(content).reverse()) {
    if (!comment.mentions?.some((person) => person.handle === token.handle))
      continue;
    content =
      content.slice(0, token.start) +
      `[@${token.handle}](lucidity://profile/${token.handle})` +
      content.slice(token.end);
  }
  return content;
}

export function commentsWithAnchor(
  comments: Comment[],
  anchor?: Comment,
): Comment[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  if (anchor) byId.set(anchor.id, anchor);
  return [...byId.values()].sort(
    (a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
      a.id.localeCompare(b.id),
  );
}
