/**
 * What to call the machine running the Lucid daemon.
 *
 * The daemon advertises its hostname on presence, so when we have it we say the real name
 * ("Mac Mini", "thinkpad", …). The fallback is for before it's introduced itself, and it must
 * not assume the hardware — the daemon is a Node process, it runs wherever Node does, and a
 * hosted flavour wouldn't be the user's computer at all.
 */
export const hostLabel = (machine: string | null | undefined): string => machine ?? 'your computer';

/** {@link hostLabel} at the start of a sentence: a real machine name is a proper noun, the fallback isn't. */
export const hostLabelAtStart = (machine: string | null | undefined): string => machine ?? 'Your computer';
