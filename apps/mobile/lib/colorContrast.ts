/** Choose the higher-contrast black/white label for an opaque hex surface. */
export function contrastingLabel(background: string, fallback: string): string {
  const match = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(background);
  if (!match) return fallback;
  const hex = match[1].length === 3 ? match[1].replace(/./g, '$&$&') : match[1];
  const channels = [0, 2, 4].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#FFFFFF';
}
