/**
 * Voice-mode prompt shaping (M8 #292). When the user is talking to Lucid by voice, the reply
 * gets read aloud by TTS — so it must be short and speakable (no markdown, code, or emoji).
 *
 * Lives in `@lucidity/shared` because BOTH ends need it: the mobile client appends it per-turn
 * (the chat system prompt is fixed at session start, but voice mode toggles per turn), and the
 * runtime references it for the future server-side path. One source of truth for the wording.
 */
export const SPOKEN_REPLY_NUDGE =
  'The user is talking to you by voice and your reply will be read aloud by a text-to-speech ' +
  'voice. Speak the way a thoughtful person actually talks: in complete, natural sentences, ' +
  'usually one to three of them. Always give a real spoken answer — never a single word or a ' +
  'clipped fragment — even if other instructions tell you to be terse, brief, or to keep ' +
  'answers to one line; those do not apply while you are speaking aloud. No markdown, headings, ' +
  'bullet lists, code blocks, tables, or emoji, and do not read out URLs; if the answer really ' +
  'needs code or a link, say so briefly and offer to show it on screen instead.';

/**
 * Append the spoken-reply nudge to a user turn destined for voice output. The mobile client
 * shows the user's plain words in the transcript but SENDS this augmented version, so Lucid
 * shapes the reply for the ear without the instruction cluttering the visible bubble.
 */
export function withSpokenReplyNudge(message: string): string {
  return `${message}\n\n[Voice mode: ${SPOKEN_REPLY_NUDGE}]`;
}
