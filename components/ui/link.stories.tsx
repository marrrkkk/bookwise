import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { Link } from './link';

const meta = {
  title: 'UI/Link',
  component: Link,
  args: { href: 'https://example.com', children: 'Example' },
} satisfies Meta<typeof Link>;

export default meta;

type Story = StoryObj<typeof Link>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4 bg-bg-canvas p-4 text-base text-text-primary">
      {children}
    </div>
  );
}

export const Variants: Story = {
  render: () => (
    <Panel>
      <Link href="https://example.com">Default link</Link>
      <Link href="https://example.com" variant="subtle">
        Subtle link
      </Link>
      <Link href="https://example.com" variant="external">
        External link
      </Link>
    </Panel>
  ),
};

export const ExternalNewTab: Story = {
  render: () => (
    <Panel>
      <Link
        href="https://example.com"
        variant="external"
        target="_blank"
      >
        Opens example in a new tab
      </Link>
    </Panel>
  ),
};
