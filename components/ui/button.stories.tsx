import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './button';

const meta = {
  title: 'UI/Button',
  component: Button,
  args: { children: 'Save' },
} satisfies Meta<typeof Button>;

export default meta;

type Story = StoryObj<typeof Button>;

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
      <Button variant="primary">Primary</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="outline">Outline</Button>
      <Button variant="danger">Danger</Button>
      <Button variant="danger-ghost">Danger ghost</Button>
    </Panel>
  ),
};

export const Sizes: Story = {
  render: () => (
    <Panel>
      <Button size="sm">Small</Button>
      <Button size="md">Medium</Button>
      <Button size="lg">Large</Button>
      <Button size="touch">Touch</Button>
    </Panel>
  ),
};

export const WithIcon: Story = {
  render: () => (
    <Panel>
      <Button
        size="sm"
        icon={
          <Plus aria-hidden="true" size={16} strokeWidth={1.75} />
        }
      >
        Add small
      </Button>
      <Button
        icon={
          <Plus aria-hidden="true" size={20} strokeWidth={1.75} />
        }
      >
        Add medium
      </Button>
    </Panel>
  ),
};

export const Loading: Story = {
  render: () => (
    <Panel>
      <Button loading>Saving</Button>
      <Button variant="secondary" loading>
        Loading still keeps its width
      </Button>
    </Panel>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Panel>
      <Button disabled>Primary disabled</Button>
      <Button variant="secondary" disabled>
        Secondary disabled
      </Button>
      <Button variant="ghost" disabled>
        Ghost disabled
      </Button>
    </Panel>
  ),
};

export const AsChild: Story = {
  render: () => (
    <Panel>
      <Button asChild>
        <a href="https://example.com">Visit example</a>
      </Button>
    </Panel>
  ),
};
