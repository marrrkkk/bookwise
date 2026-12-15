import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Kbd } from './kbd';

const meta = {
  title: 'UI/Kbd',
  component: Kbd,
} satisfies Meta<typeof Kbd>;

export default meta;

type Story = StoryObj<typeof Kbd>;

export const Basic: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2 bg-bg-canvas p-4 text-sm text-text-primary">
      Press <Kbd>N</Kbd> for a new appointment, or <Kbd>Ctrl</Kbd> +{' '}
      <Kbd>K</Kbd> to search.
    </div>
  ),
};
