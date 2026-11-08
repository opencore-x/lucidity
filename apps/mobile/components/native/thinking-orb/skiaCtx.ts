// A Canvas-2D shim backed by Skia. The upstream engine draws each orb as
// a z-sorted cloud of matte grayscale dots via `ctx.arc(...)` + `ctx.fill()`.
// We translate those calls to `SkCanvas.drawCircle`, so the engine's math
// (Fibonacci lattice, orthographic projection, painter's algorithm) runs
// byte-for-byte the same as it does on the web — Skia just replaces the
// rasterizer. No WebGL, no per-mode rewrite.
import { Skia, type SkCanvas, type SkPaint } from '@shopify/react-native-skia';
import type { Ctx2D } from '@lucidity/shared/thinking-orb';

export class SkiaCtx2D implements Ctx2D {
  fillStyle = '#000';

  private readonly paint: SkPaint;
  // The current sub-path. The engine only ever draws one circle between a
  // beginPath()/fill() pair, so a single pending {x,y,r} is enough.
  private px = 0;
  private py = 0;
  private pr = 0;

  constructor(private readonly canvas: SkCanvas) {
    this.paint = Skia.Paint();
    this.paint.setAntiAlias(true);
  }

  beginPath(): void {
    this.px = this.py = this.pr = 0;
  }

  arc(x: number, y: number, r: number, _startAngle: number, _endAngle: number): void {
    this.px = x;
    this.py = y;
    this.pr = r;
  }

  fill(): void {
    // `Skia.Color` parses the CSS `rgba(g,g,g,a)` strings the engine emits.
    this.paint.setColor(Skia.Color(this.fillStyle));
    this.canvas.drawCircle(this.px, this.py, this.pr, this.paint);
  }

  // The Picture is re-recorded from scratch every frame, so the surface is
  // already empty — nothing to clear.
  clearRect(_x: number, _y: number, _w: number, _h: number): void {}

  // Present for interface completeness. Our RN wrapper records in logical
  // points (Skia maps points→pixels for us), so it never applies the
  // device-pixel-ratio transform the web wrapper needs. Skew (b, c) is
  // unused by the engine.
  setTransform(a: number, _b: number, _c: number, d: number, e: number, f: number): void {
    this.canvas.translate(e, f);
    this.canvas.scale(a, d);
  }
}
