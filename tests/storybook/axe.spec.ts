import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  gotoStory,
  readStoryEntries,
  representativeStory,
  type StoryEntry,
} from './stories';

// found-14: every Storybook story renders axe-clean in both schemes.
// Light + dark at default density for every story; compact (light) and
// touch (dark) get an extra pass on the representative Button/Input/
// Card story so density-variable regressions (control heights) are
// caught without tripling runtime. Dark runs are verified via the
// data-theme stamp in gotoStory — never colour-scheme emulation.
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.setTimeout(90_000);

interface AxeViolationSummary {
  id: string;
  impact?: string | null;
  help: string;
  nodes: unknown[];
}

function ruleLines(violations: readonly AxeViolationSummary[]): string {
  if (violations.length === 0) {
    return '  (none)';
  }
  return violations
    .map(
      (violation) =>
        `  ${violation.id} [${violation.impact ?? 'no-impact'}] ${violation.help} (${violation.nodes.length} node${violation.nodes.length === 1 ? '' : 's'})`,
    )
    .join('\n');
}

async function expectAxeClean(
  page: Page,
  entry: StoryEntry,
  scheme: string,
): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(AXE_TAGS)
    .analyze();
  expect(
    results.violations,
    `${entry.id} (${scheme}) axe violations:\n${ruleLines(results.violations)}`,
  ).toEqual([]);
}

const index = readStoryEntries();

if (index.error !== null) {
  test('storybook index present (found-14)', () => {
    throw new Error(index.error);
  });
} else {
  const entries = index.entries;
  for (const entry of entries) {
    test(`axe light ${entry.id}`, async ({ page }) => {
      await gotoStory(page, entry, { theme: 'light', density: 'default' });
      await expectAxeClean(page, entry, 'light/default');
    });
    test(`axe dark ${entry.id}`, async ({ page }) => {
      await gotoStory(page, entry, { theme: 'dark', density: 'default' });
      await expectAxeClean(page, entry, 'dark/default');
    });
  }
  for (const title of ['UI/Button', 'UI/Input', 'UI/Card']) {
    const entry = representativeStory(entries, title);
    if (!entry) {
      continue;
    }
    test(`axe compact+light ${entry.id}`, async ({ page }) => {
      await gotoStory(page, entry, { theme: 'light', density: 'compact' });
      await expectAxeClean(page, entry, 'light/compact');
    });
    test(`axe touch+dark ${entry.id}`, async ({ page }) => {
      await gotoStory(page, entry, { theme: 'dark', density: 'touch' });
      await expectAxeClean(page, entry, 'dark/touch');
    });
  }
}
