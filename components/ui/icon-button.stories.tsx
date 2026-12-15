import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconButton } from './icon-button';

const meta = {
  title: 'UI/Icon Button',
  component: IconButton,
  args: {
    'aria-label': 'Add',
    children: (
      <Plus aria-hidden="true" size={20} strokeWidth={1.75} />
    ),
  },
} satisfies Meta<typeof IconButton>;

export default meta;

type Story = StoryObj<typeof IconButton>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 bg-bg-canvas p-4">
      {children}
    </div>
  );
}

export const Variants: Story = {
  render: () => (
    <Panel>
      <IconButton aria-label="Add item" variant="primary">
        <Plus aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Edit item" variant="secondary">
        <Pencil aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Search" variant="ghost">
        <Search aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Delete item" variant="danger-ghost">
        <Trash2 aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
    </Panel>
  ),
};

export const Sizes: Story = {
  render: () => (
    <Panel>
      <IconButton aria-label="Small search" size="sm" variant="ghost">
        <Search aria-hidden="true" size={16} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Medium search" size="md" variant="ghost">
        <Search aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Large search" size="lg" variant="ghost">
        <Search aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Touch search" size="touch" variant="ghost">
        <Search aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
    </Panel>
  ),
};

export const DisabledAndLoading: Story = {
  render: () => (
    <Panel>
      <IconButton aria-label="Disabled add" disabled>
        <Plus aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
      <IconButton aria-label="Saving add" loading>
        <Plus aria-hidden="true" size={20} strokeWidth={1.75} />
      </IconButton>
    </Panel>
  ),
};
