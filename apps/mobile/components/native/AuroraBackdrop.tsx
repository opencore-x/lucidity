import * as React from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';

/**
 * Which way the landing's mesh is tinted. The mark is monochrome glass, so this is
 * the only colour on the screen and the whole thing swings on it.
 */
export type AuroraPalette = 'violet' | 'cyan' | 'ember';

type Rgb = [number, number, number];

/** Hex to the 0..1 triples SkSL wants. Written out so the palettes below stay readable. */
const rgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

const PALETTES: Record<AuroraPalette, { core: string; accent: string; mid: string }> = {
  violet: { core: '#7C3AED', accent: '#C026D3', mid: '#3B1D8F' },
  cyan: { core: '#0EA5E9', accent: '#2DD4BF', mid: '#0C4A6E' },
  ember: { core: '#E11D48', accent: '#F97316', mid: '#7F1D1D' },
};

/**
 * Four soft lobes added over black, plus film grain, in one fragment shader.
 *
 * The shape is the point. A linear ramp cannot do it, and two SVG radials (what this
 * started as) read as two radials — the references it is drawn from all have light
 * pooling in several places at once and falling off unevenly, which is a mesh. Each
 * lobe is an ellipse whose falloff is cubed, so the core stays hot and the edge goes
 * to nothing without a visible boundary; adding rather than blending them is what
 * makes the overlaps brighten the way real light does.
 *
 * The grain matters more than it sounds. Without it a wide dark gradient bands badly
 * on an OLED, in stripes that no amount of extra colour stops removes, and every one
 * of the references carries some. One hash per fragment, +/- half of `u_grain`,
 * dithers the ramp and does the film-grain job at the same time.
 *
 * Skia rather than react-native-svg because SVG has no noise primitive worth using
 * here and would need one filter pass per lobe. It draws once and never animates.
 */
const SOURCE = Skia.RuntimeEffect.Make(`
uniform float2 u_res;
uniform float3 u_core;
uniform float3 u_accent;
uniform float3 u_mid;
uniform float u_grain;

// 1 at the centre, 0 at the ellipse's edge, squared so the falloff is wide and soft.
float lobe(float2 uv, float2 c, float rx, float ry) {
  float d = length((uv - c) / float2(rx, ry));
  float f = 1.0 - clamp(d, 0.0, 1.0);
  return f * f;
}

float hash(float2 p) {
  return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453123);
}

half4 main(float2 xy) {
  float2 uv = xy / u_res;

  float3 col = float3(0.0);
  // Behind the mark, and the brightest thing on the screen.
  col += u_core * lobe(uv, float2(0.50, 0.30), 0.95, 0.40) * 1.05;
  // Off to one side and higher, so the bloom is not symmetrical.
  col += u_accent * lobe(uv, float2(0.16, 0.08), 0.85, 0.32) * 0.55;
  // The opposite side, dimmer, to keep the falloff from reading as one circle.
  col += u_mid * lobe(uv, float2(0.90, 0.58), 0.80, 0.40) * 0.70;
  // Rising off the bottom behind the buttons.
  col += u_mid * lobe(uv, float2(0.50, 1.10), 1.20, 0.44) * 1.00;

  // The status bar sits on the top edge, so hold that band near black rather than
  // running the mesh under it. Every reference does the same.
  col *= smoothstep(0.0, 0.13, uv.y);

  col += float3(hash(xy) - 0.5) * u_grain;
  return half4(half3(clamp(col, 0.0, 1.0)), 1.0);
}
`)!;

export function AuroraBackdrop({ palette }: { palette: AuroraPalette }) {
  const { width, height } = useWindowDimensions();
  const { core, accent, mid } = PALETTES[palette];

  const uniforms = React.useMemo(
    () => ({
      u_res: [width, height],
      u_core: rgb(core),
      u_accent: rgb(accent),
      u_mid: rgb(mid),
      u_grain: 0.055,
    }),
    [width, height, core, accent, mid]
  );

  return (
    <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
      <Fill>
        <Shader source={SOURCE} uniforms={uniforms} />
      </Fill>
    </Canvas>
  );
}
