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
// --- Public booking theme (03-design/02 §6.1, additive Phase 5) ---
// sRGB hex -> OKLCH, then the five booking-page var overrides derived
// at the tenant hue: steps 3/9/10/11 of the brand scale with step-9
// lightness clamped to [52%, 58%] so white on-accent text keeps the
// §2.1 contrast the colour was validated for at save time.
function hexToOklch(hex: string): { l: number; c: number; h: number } | null {
  const rgb = parseHex(hex);
  if (!rgb) {
    return null;
  }
  const linear = rgb.map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045
      ? srgb / 12.92
      : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });
  const [lr, lg, lb] = linear as [number, number, number];
  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
  const cbrt = (value: number) => Math.cbrt(value);
  const [lp, mp, sp] = [cbrt(l), cbrt(m), cbrt(s)];
  const L = 0.2104542553 * lp + 0.793617785 * mp - 0.0040720468 * sp;
  const a = 1.9779984951 * lp - 2.428592205 * mp + 0.4505937099 * sp;
  const b = 0.0259040371 * lp + 0.7827717662 * mp - 0.808675766 * sp;
  const chroma = Math.sqrt(a * a + b * b);
  let hue = (Math.atan2(b, a) * 180) / Math.PI;
  if (hue < 0) {
    hue += 360;
  }
  return { l: L * 100, c: chroma, h: hue };
}

function oklchText(l: number, c: number, h: number): string {
  return `oklch(${l.toFixed(1)}% ${c.toFixed(3)} ${h.toFixed(1)})`;
}

/**
 * The five `/b/*` CSS custom-property overrides for a tenant brand
 * colour, or null when absent/unparseable. Keys are the runtime var
 * names in styles/tokens.css.
 */
export function brandVars(
  brandColor: string | null | undefined,
): Record<string, string> | null {
  if (!brandColor) {
    return null;
  }
  const parsed = hexToOklch(brandColor);
  if (!parsed) {
    return null;
  }
  const solidL = Math.min(58, Math.max(52, parsed.l));
  const solid = oklchText(solidL, parsed.c, parsed.h);
  return {
    '--accent-solid': solid,
    '--accent-solid-hover': oklchText(
      Math.max(0, solidL - 5),
      parsed.c,
      parsed.h,
    ),
    '--accent-subtle': oklchText(96, parsed.c * 0.094, parsed.h),
    '--accent-text': oklchText(45, parsed.c * 0.88, parsed.h),
    '--border-focus': solid,
  };
}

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
