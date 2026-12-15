import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { Tooltip } from './tooltip';

const meta = {
  title: 'UI/Tooltip',
  component: Tooltip,
  args: {
    content: 'More information',
    children: <Button variant="secondary">Hover me</Button>,
  },
} satisfies Meta<typeof Tooltip>;

export default meta;

type Story = StoryObj<typeof Tooltip>;

export const Sides: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3 bg-bg-canvas p-10">
      <Tooltip content="Tooltip on the top" side="top">
        <Button variant="secondary">Top</Button>
      </Tooltip>
      <Tooltip content="Tooltip on the right" side="right">
        <Button variant="secondary">Right</Button>
      </Tooltip>
      <Tooltip content="Tooltip on the bottom" side="bottom">
        <Button variant="secondary">Bottom</Button>
      </Tooltip>
      <Tooltip content="Tooltip on the left" side="left">
        <Button variant="secondary">Left</Button>
      </Tooltip>
    </div>
  ),
};

export const OpenByDefault: Story = {
  render: () => (
    <div className="bg-bg-canvas p-10">
      <Tooltip
        content="Deposits are refunded to the original card."
        defaultOpen
      >
        <Button variant="secondary">Deposit policy</Button>
      </Tooltip>
    </div>
  ),
};
