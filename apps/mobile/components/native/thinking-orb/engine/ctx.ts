// The tiny slice of the Canvas 2D API the dotted-orb engine actually
// touches. The upstream engine (core.ts + the mode painters) is written
// against `CanvasRenderingContext2D`; on native there is no DOM canvas,
// so we retype it against this interface and back it with Skia (see
// ../skiaCtx.ts). Keeping the surface this small is what makes the port
// a drop-in: every mode funnels its dots through `paint()`, which only
// ever calls fillStyle / beginPath / arc / fill.
export interface Ctx2D {
  fillStyle: string;
  beginPath(): void;
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void;
  fill(): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
}
