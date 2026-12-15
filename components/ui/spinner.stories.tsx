import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Spinner } from './spinner';

const meta = {
  title: 'UI/Spinner',
  component: Spinner,
  args: { 'aria-label': 'Loading' },
} satisfies Meta<typeof Spinner>;

export default meta;

type Story = StoryObj<typeof Spinner>;

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-4 bg-bg-canvas p-4 text-text-primary">
      <Spinner size={16} aria-label="Loading messages" />
      <Spinner size={20} aria-label="Loading appointments" />
      <Spinner size={24} aria-label="Loading calendar" />
    </div>
  ),
};

export const WithText: Story = {
  render: () => (
    <div className="flex items-center gap-2 bg-bg-canvas p-4 text-sm text-text-secondary">
      <Spinner size={16} aria-label="Saving changes" />
      <span>Saving changes</span>
    </div>
  ),
};
