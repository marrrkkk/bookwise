import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Separator } from './separator';

const meta = {
  title: 'UI/Separator',
  component: Separator,
  args: {},
} satisfies Meta<typeof Separator>;

export default meta;

type Story = StoryObj<typeof Separator>;

export const Horizontal: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <p className="pb-3 text-sm text-text-primary">Above</p>
      <Separator />
      <p className="pt-3 text-sm text-text-primary">Below</p>
    </div>
  ),
};

export const WithLabel: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Separator label="Today" />
    </div>
  ),
};

export const Vertical: Story = {
  render: () => (
    <div className="flex h-16 items-stretch gap-3 bg-bg-canvas p-4">
      <p className="text-sm text-text-primary">Left</p>
      <Separator orientation="vertical" />
      <p className="text-sm text-text-primary">Right</p>
    </div>
  ),
};
