import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { CalendarX } from 'lucide-react';
import { Button } from './button';
import { EmptyState } from './empty-state';

const meta = {
  title: 'UI/EmptyState',
  component: EmptyState,
} satisfies Meta<typeof EmptyState>;

export default meta;

type Story = StoryObj<typeof EmptyState>;

export const FirstUse: Story = {
  render: () => (
    <div className="bg-bg-canvas p-4">
      <EmptyState
        icon={
          <CalendarX
            aria-hidden="true"
            size={40}
            strokeWidth={1.75}
            className="h-10 w-10"
          />
        }
        title="No appointments yet"
        message="When a client books, it will appear here."
        action={<Button>Invite your first client</Button>}
      />
    </div>
  ),
};

export const Filtered: Story = {
  render: () => (
    <div className="bg-bg-canvas p-4">
      <EmptyState
        icon={
          <CalendarX
            aria-hidden="true"
            size={40}
            strokeWidth={1.75}
            className="h-10 w-10"
          />
        }
        title="No matches for “Marco”"
        message="No appointments match the current filters."
        action={<Button variant="secondary">Clear filters</Button>}
      />
    </div>
  ),
};
