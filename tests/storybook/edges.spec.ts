import { expect, test, type Page } from '@playwright/test';
import {
  gotoStory,
  maxHorizontalOverflow,
  readStoryEntries,
  representativeStory,
  type StoryEntry,
} from './stories';

// §2 layout-extremes subset runnable on stories (the full-route legs
// of edge-08…11/13 land with the booking routes in later phases):
// edge-08/09 — 320px and 380px viewports, no horizontal scroll on the
// representative Button/Input/Card stories; edge-10 — 200% root
// font-size (200% text zoom) on Card; edge-11 — WCAG 1.4.12
// text-spacing override values (07-accessibility: line-height 1.5,
// letter-spacing 0.12em, word-spacing 0.16em, paragraph spacing 2em)
// on Card; edge-13 — prefers-reduced-motion kills the skeleton
// shimmer (tokens.css guard), with the unguarded 1.4s run as control.
// Overflow tolerance is 1px for subpixel rounding.
test.setTimeout(90_000);

const OVERFLOW_TOLERANCE_PX = 1;
const REPRESENTATIVE_TITLES = [
  'UI/Button',
  'UI/Input',
  'UI/Card',
  'UI/Skeleton',
] as const;

async function skeletonTiming(page: Page): Promise<{
  durationSeconds: number;
  iterationCount: string;
}> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '#storybook-root [class*="animate-skeleton"]',
    );
    if (!el) {
      throw new Error('no animate-skeleton element in the skeleton story');
    }
    const style = getComputedStyle(el);
    return {
      durationSeconds: Number.parseFloat(style.animationDuration),
      iterationCount: style.animationIterationCount,
    };
  });
}

const index = readStoryEntries();
const byTitle = new Map<string, StoryEntry>();
const missingTitles: string[] = [];
if (index.error === null) {
  for (const title of REPRESENTATIVE_TITLES) {
    const entry = representativeStory(index.entries, title);
    if (entry) {
      byTitle.set(title, entry);
    } else {
      missingTitles.push(title);
    }
  }
}

if (index.error !== null || missingTitles.length > 0) {
  test('storybook index present with edge-subset stories (§2)', () => {
    throw new Error(
      index.error ??
        `storybook-static/index.json has no story for: ${missingTitles.join(', ')}`,
    );
  });
} else {
  const mustStory = (title: string): StoryEntry => {
    const entry = byTitle.get(title);
    if (!entry) {
      throw new Error(`no representative story for ${title}`);
    }
    return entry;
  };

  for (const width of [320, 380]) {
    for (const title of ['UI/Button', 'UI/Input', 'UI/Card'] as const) {
      const entry = mustStory(title);
      test(`edge-${width === 320 ? '08' : '09'} ${width}px no horizontal scroll — ${entry.id}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await gotoStory(page, entry, { theme: 'light', density: 'default' });
        const overflow = await maxHorizontalOverflow(page);
        expect(
          overflow,
          `${entry.id} @${width}px: scrollWidth exceeds clientWidth by ${overflow}px`,
        ).toBeLessThanOrEqual(OVERFLOW_TOLERANCE_PX);
      });
    }
  }

  test('edge-10 200% root font-size: card story has no horizontal overflow', async ({
    page,
  }) => {
    const entry = mustStory('UI/Card');
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoStory(page, entry, { theme: 'light', density: 'default' });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    const overflow = await maxHorizontalOverflow(page);
    expect(
      overflow,
      `${entry.id} @200% font-size: scrollWidth exceeds clientWidth by ${overflow}px`,
    ).toBeLessThanOrEqual(OVERFLOW_TOLERANCE_PX);
  });

  test('edge-11 text-spacing override (1.4.12): card story has no horizontal overflow', async ({
    page,
  }) => {
    const entry = mustStory('UI/Card');
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoStory(page, entry, { theme: 'light', density: 'default' });
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = [
        '#storybook-root, #storybook-root * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }',
        '#storybook-root p { margin-bottom: 2em !important; }',
      ].join('\n');
      document.head.append(style);
    });
    const overflow = await maxHorizontalOverflow(page);
    expect(
      overflow,
      `${entry.id} with text-spacing override: scrollWidth exceeds clientWidth by ${overflow}px`,
    ).toBeLessThanOrEqual(OVERFLOW_TOLERANCE_PX);
  });

  test('edge-13 reduced motion kills the skeleton shimmer (tokens.css guard)', async ({
    page,
  }) => {
    const entry = mustStory('UI/Skeleton');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoStory(page, entry, { theme: 'light', density: 'default' });
    const timing = await skeletonTiming(page);
    expect(
      timing.iterationCount,
      'reduced-motion guard must cap animation-iteration-count at 1',
    ).toBe('1');
    expect(
      timing.durationSeconds,
      `guard sets animation-duration to 0.01ms (0.00001s), got ${timing.durationSeconds}s`,
    ).toBeLessThanOrEqual(0.001);
  });

  test('skeleton shimmer runs at 1.4s without reduced-motion preference (control)', async ({
    page,
  }) => {
    const entry = mustStory('UI/Skeleton');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await gotoStory(page, entry, { theme: 'light', density: 'default' });
    const timing = await skeletonTiming(page);
    expect(
      timing.durationSeconds,
      `animate-skeleton token is 1.4s, got ${timing.durationSeconds}s`,
    ).toBeGreaterThan(1);
    expect(timing.durationSeconds).toBeLessThanOrEqual(1.5);
  });
}
