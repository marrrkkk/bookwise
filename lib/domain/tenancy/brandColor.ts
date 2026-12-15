// Brand-colour contrast (07-workflows/05 §2.1): the booking page puts
// WHITE text on the tenant brand colour, so the colour is refused when
// white on it measures below WCAG 4.5:1. Pure math, no imports beyond
// types — unit-tested incl. the refusal message (workflow S6).

function parseHex(hex: string): [number, number, number] | null {
  const trimmed = hex.trim();
  const six = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (six) {
    const value = Number.parseInt(six[1] as string, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }
  const three = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (three) {
    const digits = three[1] as string;
    return [
      Number.parseInt(digits[0] as string, 16) * 17,
      Number.parseInt(digits[1] as string, 16) * 17,
      Number.parseInt(digits[2] as string, 16) * 17,
    ];
  }
  return null;
}

function channelLuminance(channel: number): number {
  const running = channel / 255;
  return running <= 0.03928
    ? running / 12.92
    : Math.pow((running + 0.055) / 1.055, 2.4);
}

export function relativeLuminanceHex(hex: string): number | null {
  const rgb = parseHex(hex);
  if (!rgb) {
    return null;
  }
  const [r, g, b] = rgb;
  return (
    0.2126 * channelLuminance(r as number) +
    0.7152 * channelLuminance(g as number) +
    0.0722 * channelLuminance(b as number)
  );
}

/** WCAG contrast ratio between two hex colours, or null if unparseable. */
export function contrastRatioHex(hexA: string, hexB: string): number | null {
  const lumA = relativeLuminanceHex(hexA);
  const lumB = relativeLuminanceHex(hexB);
  if (lumA === null || lumB === null) {
    return null;
  }
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export const MIN_BRAND_CONTRAST = 4.5;

/**
 * The §2.1 refusal line for a brand colour failing the white-text
 * check ("White text on this colour is 2.1:1 — choose a darker
 * shade"), or null when the colour passes / is absent. Unparseable
 * input returns the shape message instead — the settings schema
 * already pins #rrggbb, so this is a domain backstop.
 */
export function brandColorContrastError(
  brandColor: string | null | undefined,
): string | null {
  if (!brandColor) {
    return null;
  }
  const ratio = contrastRatioHex(brandColor, '#ffffff');
  if (ratio === null) {
    return 'Use a colour like #1a73e8';
  }
  if (ratio < MIN_BRAND_CONTRAST) {
    return `White text on this colour is ${ratio.toFixed(1)}:1 — choose a darker shade`;
  }
  return null;
}
