// markdown-it@10 ships no types and @types/markdown-it isn't installed. We only use the
// constructor, `parse()` and `parseInline()`, plus the handful of token fields the MarkdownView walker
// reads — so this minimal ambient declaration is enough (picked up via tsconfig **/*.ts).
declare module 'markdown-it' {
  export interface MarkdownItToken {
    type: string;
    tag: string;
    content: string;
    info: string;
    markup: string;
    nesting: number;
    level: number;
    /** [lineStart, lineEnd) of the block's source, or null for inline/generated tokens. */
    map: [number, number] | null;
    /** `[name, value]` pairs, or null when the token carries none. The Android MarkdownView
     *  reads `href` off a `link_open` so a link can actually be tapped; iOS never needs this
     *  because SwiftUI's own markdown renderer handles the whole inline span. */
    attrs?: [string, string][] | null;
    children: MarkdownItToken[] | null;
  }

  export interface MarkdownItOptions {
    html?: boolean;
    linkify?: boolean;
    breaks?: boolean;
    typographer?: boolean;
  }

  export default class MarkdownIt {
    constructor(options?: MarkdownItOptions);
    parse(src: string, env: unknown): MarkdownItToken[];
    /** One `inline` token whose `children` are the parsed span, as `parse()` would produce. */
    parseInline(src: string, env: unknown): MarkdownItToken[];
  }
}
