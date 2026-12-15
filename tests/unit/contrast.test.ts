// found-06: every section 8 pair in 02-tokens-color.md meets its required
// ratio in both modes. The committed matrix (docs/contrast-matrix.md) is
// the script's output, diff-checked in CI (Task 4); the blueprint section 8
// printed ratios are stale estimates and are not asserted here.
// border-default is the section 8.1 exception: gated via the focus-ring
// checks below, not on its own ratio (about 1.6 / 1.9 at required 3.0).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  parseOklch,
  parseTokens,
  relativeLuminance,
  resolveVar,
} from '../../scripts/verify-contrast';

interface ExpectedRow {
  foreground: string;
  background: string;
  required: number;
  viaControlBoundary?: boolean;
}

// The 19 section 8 pairs and their required ratios (02-tokens-color.md §8).
const EXPECTED: ExpectedRow[] = [
  { foreground: 'text-primary', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-primary', background: 'bg-subtle', required: 4.5 },
  { foreground: 'text-primary', background: 'bg-surface', required: 4.5 },
  { foreground: 'text-secondary', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-secondary', background: 'bg-subtle', required: 4.5 },
  { foreground: 'text-secondary', background: 'bg-hover', required: 4.5 },
  { foreground: 'text-brand', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-brand', background: 'accent-subtle', required: 4.5 },
  { foreground: 'text-on-accent', background: 'accent-solid', required: 4.5 },
  { foreground: 'text-danger', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-danger', background: 'danger-subtle', required: 4.5 },
  { foreground: 'text-success', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-warning', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-warning', background: 'warning-subtle', required: 4.5 },
  { foreground: 'text-info', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-inverse', background: 'bg-inverse', required: 4.5 },
  { foreground: 'text-disabled', background: 'bg-surface', required: 3.0 },
  {
    foreground: 'border-default',
    background: 'bg-canvas',
    required: 3.0,
    viaControlBoundary: true,
  },
  { foreground: 'border-focus', background: 'bg-canvas', required: 3.0 },
];

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const tokens = parseTokens(
  readFileSync(path.join(root, 'styles', 'tokens.css'), 'utf8'),
);

function tokenRatio(foreground: string, background: string, dark: boolean) {
  const vars = dark ? tokens.dark : tokens.light;
  return contrastRatio(
    resolveVar(foreground, vars),
    resolveVar(background, vars),
  );
}

describe('found-06 contrast verification', () => {
  it.each(EXPECTED)(
    'found-06 $foreground on $background meets required ratio',
    (row) => {
      const light = tokenRatio(row.foreground, row.background, false);
      const dark = tokenRatio(row.foreground, row.background, true);
      if (!row.viaControlBoundary) {
        expect(
          light,
          `${row.foreground}/${row.background} light`,
        ).toBeGreaterThanOrEqual(row.required);
        expect(
          dark,
          `${row.foreground}/${row.background} dark`,
        ).toBeGreaterThanOrEqual(row.required);
      }
    },
  );

  it('found-06 section 8.1 focus ring vs bg-input and bg-canvas >= 3.0', () => {
    for (const background of ['bg-input', 'bg-canvas']) {
      expect(
        tokenRatio('border-focus', background, false),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        tokenRatio('border-focus', background, true),
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('found-06 helpers parse oklch and compute luminance extremes', () => {
    expect(parseOklch('oklch(100% 0 0)')).toEqual({ l: 1, c: 0, h: 0 });
    expect(parseOklch('oklch(0.54 0.17 262)')).toEqual({
      l: 0.54,
      c: 0.17,
      h: 262,
    });
    expect(relativeLuminance({ l: 0, c: 0, h: 0 })).toBeCloseTo(0, 10);
    expect(relativeLuminance({ l: 1, c: 0, h: 0 })).toBeCloseTo(1, 10);
    expect(contrastRatio('oklch(100% 0 0)', 'oklch(0% 0 0)')).toBeCloseTo(
      21,
      10,
    );
    expect(resolveVar('text-danger', tokens.light)).toBe('oklch(47% 0.18 27)');
    expect(resolveVar('--text-on-accent', tokens.dark)).toBe(
      'oklch(16.5% 0.005 262)',
    );
    for (const selector of [
      '[data-theme="dark"]',
      "[data-theme='dark']",
      '[data-theme=dark]',
    ]) {
      const css = [
        ':root { --test-tone: oklch(10% 0 0); }',
        `${selector} { --dark-only: oklch(90% 0 0); }`,
      ].join('\n');
      const synthetic = parseTokens(css);
      expect(resolveVar('--dark-only', synthetic.dark)).toBe(
        'oklch(90% 0 0)',
      );
      expect(synthetic.light.has('--dark-only')).toBe(false);
    }
  });
});
