import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Search } from 'lucide-react';
import { Field } from './field';
import { Input } from './input';

const meta = {
  title: 'UI/Input',
  component: Input,
  args: { 'aria-label': 'Name', placeholder: 'Your name' },
} satisfies Meta<typeof Input>;

export default meta;

type Story = StoryObj<typeof Input>;

export const WithField: Story = {
  render: () => (
    <div className="flex w-full max-w-80 flex-col gap-4 bg-bg-canvas p-4">
      <Field id="story-name" label="Full name" required>
        <Input autoComplete="name" placeholder="Ada Lovelace" />
      </Field>
      <Field id="story-email" label="Email" required>
        <Input
          type="email"
          autoComplete="email"
          placeholder="ada@example.com"
        />
      </Field>
    </div>
  ),
};

export const PrefixSuffix: Story = {
  render: () => (
    <div className="w-full max-w-80 bg-bg-canvas p-4">
      <Field id="story-search" label="Search clients" optional>
        <Input
          type="search"
          prefix={<Search aria-hidden="true" size={16} strokeWidth={1.75} />}
          suffix={<span className="text-xs">Esc</span>}
          autoComplete="off"
          placeholder="Search"
        />
      </Field>
    </div>
  ),
};

export const Invalid: Story = {
  render: () => (
    <div className="w-full max-w-80 bg-bg-canvas p-4">
      <Field
        id="story-invalid-email"
        label="Email"
        error="Enter a valid email address"
      >
        <Input type="email" autoComplete="email" defaultValue="not-an-email" />
      </Field>
    </div>
  ),
};

export const DisabledReadonly: Story = {
  render: () => (
    <div className="flex w-full max-w-80 flex-col gap-4 bg-bg-canvas p-4">
      <Field id="story-disabled" label="Disabled">
        <Input disabled defaultValue="Cannot edit" />
      </Field>
      <Field id="story-readonly" label="Read-only">
        <Input readOnly defaultValue="Reference only" />
      </Field>
    </div>
  ),
};
