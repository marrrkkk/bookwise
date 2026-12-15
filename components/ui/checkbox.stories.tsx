import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { Checkbox } from './checkbox';

const meta = {
  title: 'UI/Checkbox',
  component: Checkbox,
  args: { label: 'Accept bookings', defaultChecked: true },
} satisfies Meta<typeof Checkbox>;

export default meta;

type Story = StoryObj<typeof Checkbox>;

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
      <Checkbox label="Accept bookings" defaultChecked />
      <Checkbox label="Accept bookings" />
    </Panel>
  ),
};

export const WithDescription: Story = {
  render: () => (
    <Panel>
      <Checkbox
        label="Deposit required"
        description="Guests pay a deposit before confirming."
        defaultChecked
      />
    </Panel>
  ),
};

export const WithError: Story = {
  render: () => (
    <Panel>
      <Checkbox
        label="I agree to the cancellation policy"
        error="Please accept the policy to continue"
      />
    </Panel>
  ),
};

export const Indeterminate: Story = {
  render: () => (
    <Panel>
      <Checkbox label="Some services selected" checked="indeterminate" />
    </Panel>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Panel>
      <Checkbox label="Checked and disabled" defaultChecked disabled />
      <Checkbox label="Unchecked and disabled" disabled />
    </Panel>
  ),
};

export const Bare: Story = {
  render: () => (
    <Panel>
      <Checkbox aria-label="Select row" defaultChecked />
    </Panel>
  ),
};
