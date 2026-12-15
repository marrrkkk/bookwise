import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readStoryEntries } from './stories';

// found-15: every Phase-2 component has a story. The registry mirrors
// the Phase 2 scope ruling (the §1 Phase-2 rows + 2.12 form primitives
// pulled forward + 4.10 alert completion) plus the foundation story.
// The stories-file leg always runs; the index leg runs when
// storybook-static/index.json exists — CI runs vitest before Build
// Storybook, so there the file leg is the enforced check (with a loud
// skip note) and the Playwright harness covers the index after build.
const REGISTRY = [
  {
    name: 'button',
    file: 'components/ui/button.stories.tsx',
    title: 'UI/Button',
  },
  {
    name: 'icon-button',
    file: 'components/ui/icon-button.stories.tsx',
    title: 'UI/Icon Button',
  },
  { name: 'link', file: 'components/ui/link.stories.tsx', title: 'UI/Link' },
  { name: 'input', file: 'components/ui/input.stories.tsx', title: 'UI/Input' },
  {
    name: 'textarea',
    file: 'components/ui/textarea.stories.tsx',
    title: 'UI/Textarea',
  },
  {
    name: 'select',
    file: 'components/ui/select.stories.tsx',
    title: 'UI/Select',
  },
  {
    name: 'checkbox',
    file: 'components/ui/checkbox.stories.tsx',
    title: 'UI/Checkbox',
  },
  { name: 'radio', file: 'components/ui/radio.stories.tsx', title: 'UI/Radio' },
  {
    name: 'switch',
    file: 'components/ui/switch.stories.tsx',
    title: 'UI/Switch',
  },
  {
    name: 'avatar',
    file: 'components/ui/avatar.stories.tsx',
    title: 'UI/Avatar',
  },
  { name: 'badge', file: 'components/ui/badge.stories.tsx', title: 'UI/Badge' },
  { name: 'card', file: 'components/ui/card.stories.tsx', title: 'UI/Card' },
  {
    name: 'skeleton',
    file: 'components/ui/skeleton.stories.tsx',
    title: 'UI/Skeleton',
  },
  {
    name: 'separator',
    file: 'components/ui/separator.stories.tsx',
    title: 'UI/Separator',
  },
  {
    name: 'tooltip',
    file: 'components/ui/tooltip.stories.tsx',
    title: 'UI/Tooltip',
  },
  {
    name: 'spinner',
    file: 'components/ui/spinner.stories.tsx',
    title: 'UI/Spinner',
  },
  { name: 'field', file: 'components/ui/field.stories.tsx', title: 'UI/Field' },
  { name: 'alert', file: 'components/ui/alert.stories.tsx', title: 'UI/Alert' },
  {
    name: 'skip-link',
    file: 'components/ui/skip-link.stories.tsx',
    title: 'UI/SkipLink',
  },
  {
    name: 'live-region',
    file: 'components/ui/live-region.stories.tsx',
    title: 'UI/LiveRegion',
  },
  { name: 'form', file: 'components/ui/form.stories.tsx', title: 'UI/Form' },
  {
    name: 'foundation',
    file: 'components/foundation.stories.tsx',
    title: 'Foundation/Tokens',
  },
] as const;

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const index = readStoryEntries();

describe('story inventory (found-15)', () => {
  for (const { name, file } of REGISTRY) {
    it(`${name} has a stories file (${file})`, () => {
      expect(existsSync(path.join(repoRoot, file)), `missing ${file}`).toBe(
        true,
      );
    });
  }

  it('storybook index contains an entry per registry component', () => {
    if (index.error !== null) {
      console.warn(
        `[found-15] ${index.error} Index leg skipped; the stories-file leg above is still enforced.`,
      );
      return;
    }
    const titles = new Set(index.entries.map((entry) => entry.title));
    for (const { name, title } of REGISTRY) {
      expect(
        titles.has(title),
        `${name}: no story entry titled "${title}" in storybook-static/index.json`,
      ).toBe(true);
    }
  });
});
