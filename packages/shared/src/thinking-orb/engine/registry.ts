// Mode key → frame painter. Kept separate from the presets so tree
// shaking can in principle drop unused modes in custom builds.

import type { ModeKey } from '../presets.js';
import type { ModeDraw } from './types.js';
import { drawGlobe, drawRubik, drawWave } from './lattice.js';
import { drawMorph } from './morph.js';
import { drawOrbits } from './orbits.js';
import { drawRibbon } from './ribbon.js';

export const MODE_DRAWS: Record<ModeKey, ModeDraw> = {
  orbits: drawOrbits,
  globe: drawGlobe,
  rubik: drawRubik,
  wave: drawWave,
  ribbon: drawRibbon,
  morph: drawMorph
};
