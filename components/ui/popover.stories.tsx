import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

const meta = {
  title: 'UI/Popover',
  component: PopoverContent,
} satisfies Meta<typeof PopoverContent>;

export default meta;

type Story = StoryObj<typeof PopoverContent>;

export const Basic: Story = {
  render: () => (
    <div className="flex bg-bg-canvas p-4">
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="secondary">Open popover</Button>
        </PopoverTrigger>
        <PopoverContent>
          <p className="text-sm font-medium text-text-primary">
            Anchored content
          </p>
          <p className="text-sm text-text-secondary">
            Collision-aware placement; Esc dismisses.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  ),
};
