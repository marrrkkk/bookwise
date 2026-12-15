import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import {
  Skeleton,
  SkeletonAvatar,
  SkeletonCard,
  SkeletonRow,
  SkeletonTable,
  SkeletonText,
} from './skeleton';

const meta = {
  title: 'UI/Skeleton',
  component: Skeleton,
  args: { className: 'h-4 w-40' },
} satisfies Meta<typeof Skeleton>;

export default meta;

type Story = StoryObj<typeof Skeleton>;

function LoadingShell({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="w-96 max-w-full bg-bg-canvas p-4">
      <span className="sr-only">Loading</span>
      {children}
    </div>
  );
}

export const Text: Story = {
  render: () => (
    <LoadingShell>
      <SkeletonText lines={3} />
    </LoadingShell>
  ),
};

export const Avatar: Story = {
  render: () => (
    <LoadingShell>
      <div className="flex items-center gap-3">
        <SkeletonAvatar size={24} />
        <SkeletonAvatar size={32} />
        <SkeletonAvatar size={40} />
        <SkeletonAvatar size={56} />
      </div>
    </LoadingShell>
  ),
};

export const Row: Story = {
  render: () => (
    <LoadingShell>
      <div className="flex flex-col gap-4">
        <SkeletonRow />
        <SkeletonRow />
      </div>
    </LoadingShell>
  ),
};

export const Card: Story = {
  render: () => (
    <LoadingShell>
      <SkeletonCard />
    </LoadingShell>
  ),
};

export const Table: Story = {
  render: () => (
    <LoadingShell>
      <SkeletonTable rows={4} cols={4} />
    </LoadingShell>
  ),
};
