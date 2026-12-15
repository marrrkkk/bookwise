import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { Switch } from './switch';

const meta = {
  title: 'UI/Switch',
  component: Switch,
  args: { label: 'Online booking', defaultChecked: true },
} satisfies Meta<typeof Switch>;

export default meta;

type Story = StoryObj<typeof Switch>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-80 flex-col gap-4 bg-bg-canvas p-4">
      {children}
    </div>
  );
}

export const Labelled: Story = {
  render: () => (
    <Panel>
      <Switch label="Online booking" defaultChecked />
      <Switch label="Online booking" />
    </Panel>
  ),
};

export const WithDescription: Story = {
  render: () => (
    <Panel>
      <Switch
        label="Reminders"
        description="Guests get a reminder before their visit."
        defaultChecked
      />
    </Panel>
  ),
};

export const WithError: Story = {
  render: () => (
    <Panel>
      <Switch
        label="Payments"
        error="Turn on payments to take deposits"
      />
    </Panel>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Panel>
      <Switch label="Checked and disabled" defaultChecked disabled />
      <Switch label="Unchecked and disabled" disabled />
    </Panel>
  ),
};

export const Bare: Story = {
  render: () => (
    <Panel>
      <Switch aria-label="Toggle online booking" defaultChecked />
    </Panel>
  ),
};
