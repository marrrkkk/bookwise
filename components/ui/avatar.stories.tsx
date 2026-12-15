import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { Avatar, type AvatarColor } from './avatar';

const meta = {
  title: 'UI/Avatar',
  component: Avatar,
  args: { name: 'Marco Reyes' },
} satisfies Meta<typeof Avatar>;

export default meta;

type Story = StoryObj<typeof Avatar>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 bg-bg-canvas p-4">
      {children}
    </div>
  );
}

export const Sizes: Story = {
  render: () => (
    <Panel>
      <Avatar name="Marco Reyes" size={24} />
      <Avatar name="Marco Reyes" size={32} />
      <Avatar name="Marco Reyes" size={40} />
      <Avatar name="Marco Reyes" size={56} />
    </Panel>
  ),
};

export const Colors: Story = {
  render: () => {
    const colors: AvatarColor[] = [
      'data-1',
      'data-2',
      'data-3',
      'data-4',
      'data-5',
      'data-6',
      'data-7',
      'data-8',
    ];
    return (
      <Panel>
        {colors.map((color) => (
          <Avatar key={color} name="Marco Reyes" color={color} />
        ))}
      </Panel>
    );
  },
};

export const StatusDot: Story = {
  render: () => (
    <Panel>
      <Avatar name="Ana Santos" status="success" />
      <Avatar name="Ana Santos" status="warning" />
      <Avatar name="Ana Santos" status="danger" />
      <Avatar name="Ana Santos" status="neutral" />
    </Panel>
  ),
};

export const Initials: Story = {
  render: () => (
    <Panel>
      <Avatar name="Marco Reyes" />
      <Avatar name="Cher" />
      <Avatar name="Ana Maria Santos" />
    </Panel>
  ),
};
