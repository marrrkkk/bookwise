import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

export interface ContrastPair {
  foreground: string;
  background: string;
  required: number;
  restricted?: boolean;
  viaControlBoundary?: boolean;
}

/**
 * Exactly the pairs in blueprints/03-design/02-tokens-color.md section 8.
 * `border-default` is not gated on its own ratio: section 8.1 lets it pass
 * through the focus-ring checks in SECTION_81_CHECKS instead.
 */
export const PAIRS: ContrastPair[] = [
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
  {
    foreground: 'text-warning',
    background: 'warning-subtle',
    required: 4.5,
  },
  { foreground: 'text-info', background: 'bg-canvas', required: 4.5 },
  { foreground: 'text-inverse', background: 'bg-inverse', required: 4.5 },
  {
    foreground: 'text-disabled',
    background: 'bg-surface',
    required: 3.0,
    restricted: true,
  },
  {
    foreground: 'border-default',
    background: 'bg-canvas',
    required: 3.0,
    viaControlBoundary: true,
  },
  { foreground: 'border-focus', background: 'bg-canvas', required: 3.0 },
];

/** Section 8.1: focus ring vs adjacent surface and vs control fill. */
export const SECTION_81_CHECKS: ContrastPair[] = [
  { foreground: 'border-focus', background: 'bg-input', required: 3.0 },
  { foreground: 'border-focus', background: 'bg-canvas', required: 3.0 },
];

export interface TokenMaps {
  light: Map<string, string>;
  dark: Map<string, string>;
}

function extractBlock(css: string, pattern: RegExp, label: string): string {
  const match = pattern.exec(css);
  if (match === null)
    throw new Error(`Selector not found in tokens.css: ${label}`);
  const open = match.index + match[0].length - 1;
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  throw new Error(`Unclosed block in tokens.css: ${label}`);
}

function parseVarBlock(block: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars.set(match[1], match[2].trim());
  }
  return vars;
}

/** Light vars from :root; dark vars are light overlaid with the dark block. */
export function parseTokens(css: string): TokenMaps {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const light = parseVarBlock(extractBlock(clean, /:root\s*\{/, ':root'));
  const dark = new Map(light);
  // Prettier rewrites the selector quoting, so accept every quoting form.
  const darkPattern = /\[data-theme=(?:"dark"|'dark'|dark)\]\s*\{/;
  for (const [name, value] of parseVarBlock(
    extractBlock(clean, darkPattern, '[data-theme="dark"]'),
  )) {
    dark.set(name, value);
  }
  return { light, dark };
}

/** Follow var(--x) references (semantic -> palette/functional) to a value. */
export function resolveVar(name: string, vars: Map<string, string>): string {
  let current = name.startsWith('--') ? name : `--${name}`;
  for (let hop = 0; hop < 8; hop += 1) {
    const value = vars.get(current);
    if (value === undefined) throw new Error(`Unknown token ${current}`);
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    if (ref === null) return value;
    current = ref[1];
  }
  throw new Error(`Token reference chain too long at ${name}`);
}

export function parseOklch(value: string): Oklch {
  const match =
    /oklch\(\s*(\d+(?:\.\d+)?)(%?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*[\d.]+)?\s*\)/.exec(
      value.trim(),
    );
  if (match === null) {
    throw new Error(`Expected an oklch() colour, got: ${value}`);
  }
  const lightness = Number.parseFloat(match[1]);
  return {
    l: match[2] === '%' ? lightness / 100 : lightness,
    c: Number.parseFloat(match[3]),
    h: Number.parseFloat(match[4]),
  };
}

/** OKLCH -> OKLab -> linear sRGB (Ottosson matrices) -> WCAG luminance. */
export function relativeLuminance(color: Oklch): number {
  const hue = (color.h * Math.PI) / 180;
  const a = color.c * Math.cos(hue);
  const b = color.c * Math.sin(hue);
  const l = color.l + 0.3963377774 * a + 0.2158037573 * b;
  const m = color.l - 0.1055613458 * a - 0.0638541728 * b;
  const s = color.l - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l * l * l;
  const m3 = m * m * m;
  const s3 = s * s * s;
  const r = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const blue = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;
  // No gamut clamping: the luminance coefficients sum the linear terms as-is.
  return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
}

export function contrastRatio(foreground: string, background: string): number {
  const first = relativeLuminance(parseOklch(foreground));
  const second = relativeLuminance(parseOklch(background));
  const light = Math.max(first, second);
  const dark = Math.min(first, second);
  return (light + 0.05) / (dark + 0.05);
}

function ratioForPair(pair: ContrastPair, vars: Map<string, string>): number {
  return contrastRatio(
    resolveVar(pair.foreground, vars),
    resolveVar(pair.background, vars),
  );
}

interface PairResult {
  pair: ContrastPair;
  light: number;
  dark: number;
}

interface CheckResult {
  check: ContrastPair;
  light: number;
  dark: number;
}

function buildMatrixMarkdown(
  results: PairResult[],
  checks: CheckResult[],
): string {
  const lines: string[] = [
    '# Contrast matrix',
    '',
    'Generated by `scripts/verify-contrast.ts` (`npm run contrast`) from',
    '`styles/tokens.css`. Pairs are blueprints/03-design/02-tokens-color.md',
    'section 8; ratios are measured WCAG 2.x relative-luminance contrasts.',
    '',
    '| Foreground | Background | Light | Dark | Required | Status |',
    '|---|---|---|---|---|---|',
  ];
  for (const result of results) {
    const { pair, light, dark } = result;
    let status: string;
    if (pair.viaControlBoundary) {
      const viaLight = checks.every((c) => c.light >= c.check.required);
      const viaDark = checks.every((c) => c.dark >= c.check.required);
      status = viaLight && viaDark ? 'pass via section 8.1' : 'fail';
    } else if (light >= pair.required && dark >= pair.required) {
      status = pair.restricted ? 'pass, restricted' : 'pass';
    } else {
      status = 'fail';
    }
    lines.push(
      `| \`${pair.foreground}\` | \`${pair.background}\` | ${light.toFixed(1)} | ${dark.toFixed(1)} | ${pair.required.toFixed(1)} | ${status} |`,
    );
  }
  lines.push(
    '',
    'Section 8.1 checks (asserted separately; the bg-canvas check',
    'repeats the last table row by design):',
    '',
  );
  lines.push('| Foreground | Background | Light | Dark | Required | Status |');
  lines.push('|---|---|---|---|---|---|');
  for (const result of checks) {
    const { check, light, dark } = result;
    const status =
      light >= check.required && dark >= check.required ? 'pass' : 'fail';
    lines.push(
      `| \`${check.foreground}\` | \`${check.background}\` | ${light.toFixed(1)} | ${dark.toFixed(1)} | ${check.required.toFixed(1)} | ${status} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

export function main(): number {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tokens = parseTokens(
    readFileSync(path.join(root, 'styles', 'tokens.css'), 'utf8'),
  );
  const failures: string[] = [];

  const checks: CheckResult[] = SECTION_81_CHECKS.map((check) => {
    const light = ratioForPair(check, tokens.light);
    const dark = ratioForPair(check, tokens.dark);
    if (light < check.required) {
      failures.push(
        `section 8.1 ${check.foreground} on ${check.background} (light): ${light.toFixed(2)} < ${check.required.toFixed(1)}`,
      );
    }
    if (dark < check.required) {
      failures.push(
        `section 8.1 ${check.foreground} on ${check.background} (dark): ${dark.toFixed(2)} < ${check.required.toFixed(1)}`,
      );
    }
    return { check, light, dark };
  });

  const results: PairResult[] = PAIRS.map((pair) => {
    const light = ratioForPair(pair, tokens.light);
    const dark = ratioForPair(pair, tokens.dark);
    if (!pair.viaControlBoundary) {
      if (light < pair.required) {
        failures.push(
          `${pair.foreground} on ${pair.background} (light): ${light.toFixed(2)} < ${pair.required.toFixed(1)}`,
        );
      }
      if (dark < pair.required) {
        failures.push(
          `${pair.foreground} on ${pair.background} (dark): ${dark.toFixed(2)} < ${pair.required.toFixed(1)}`,
        );
      }
    }
    return { pair, light, dark };
  });

  const markdown = buildMatrixMarkdown(results, checks);
  writeFileSync(path.join(root, 'docs', 'contrast-matrix.md'), markdown);
  console.log(markdown);

  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    console.error(
      `contrast: FAIL (${failures.length} check(s) below required); ` +
        'matrix written to docs/contrast-matrix.md',
    );
    return 1;
  }
  console.log(
    `contrast: all ${PAIRS.length} pairs pass in light and dark; ` +
      `${SECTION_81_CHECKS.length} section 8.1 checks pass. ` +
      'Matrix written to docs/contrast-matrix.md.',
  );
  return 0;
}

const entrypoint = process.argv[1];
const isMain =
  entrypoint !== undefined &&
  path.resolve(entrypoint) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = main();
}
