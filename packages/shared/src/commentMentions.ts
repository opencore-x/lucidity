/** Handle tokens in prose. Code, escaped @ signs, email addresses and URLs are not pings. */
export function commentMentionTokens(content: string): { handle: string; start: number; end: number }[] {
  const prose = content.replace(
    /(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\1[^\n]*(?:\n|$)|$)|(`+)[^`]*?\2|https?:\/\/\S+|\]\([^)]*\)|\\@/g,
    (match) => ' '.repeat(match.length),
  );
  return [...prose.matchAll(/(?<![\w@/])@([a-z0-9_]{3,20})(?![\w@])/gi)]
    .filter((match) => /[a-z0-9]/i.test(match[1]!))
    .map((match) => ({ handle: match[1]!.toLowerCase(), start: match.index!, end: match.index! + match[0].length }));
}

/** Completion at the end of the draft, shared by the native comment composers. */
export function commentMentionQuery(text: string): { start: number; query: string } | null {
  const match = /(?:^|[\s(])@([a-z0-9_]{0,20})$/i.exec(text);
  if (!match) return null;
  return { start: text.length - match[1]!.length - 1, query: match[1]!.toLowerCase() };
}

export type CommentMention = { userId: string; handle: string };
export type CommentMentionCandidate = CommentMention & { name: string; avatarUrl: string | null };
