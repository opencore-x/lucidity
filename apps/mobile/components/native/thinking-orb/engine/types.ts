// Engine-level contracts shared by every mode implementation.

import type { ModeOpts } from './profiles';
import type { Ctx2D } from './ctx';

export type { Dot } from './core';

/** One frame painter: draws a mode into a 2D context at CSS-px `size`. */
export type ModeDraw = (
  ctx: Ctx2D,
  size: number,
  t: number,
  dark: boolean,
  opts: ModeOpts
) => void;
