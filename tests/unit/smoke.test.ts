// found-01 unit-level smoke: CI proves the full fresh-clone sequence
// (`npm ci && npm run db:reset && npm run db:seed && npm run dev`); this
// test only proves the placeholder page renders its honest copy in node.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Page from '../../app/page';

describe('app shell smoke', () => {
  it('renders the Bookwise foundation placeholder (found-01)', () => {
    const html = renderToStaticMarkup(createElement(Page));
    expect(html).toContain('Bookwise');
    expect(html).toContain('foundation build');
    expect(html).toContain('booking pages arrive in later phases');
  });
});
