// D1 cn(): tailwind-merge makes the last conflicting class win, clsx
// filters falsy conditionals (05-components §11.2 merge-last contract).
import { describe, expect, it } from 'vitest';
import { cn } from '../../components/ui/cn';

describe('cn', () => {
  it('keeps only the last of conflicting classes', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
    expect(cn('px-2', 'p-4')).toBe('p-4');
    expect(cn('p-4', 'p-2')).toBe('p-2');
  });

  it('filters falsy conditionals', () => {
    expect(cn('p-2', false && 'p-4', undefined, null)).toBe('p-2');
    expect(cn('p-2', true && 'p-4')).toBe('p-4');
  });

  it('merges non-conflicting classes', () => {
    expect(cn('p-2', 'text-sm')).toBe('p-2 text-sm');
  });
});
