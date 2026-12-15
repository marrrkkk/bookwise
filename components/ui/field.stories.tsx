import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Field } from './field';
import { Input } from './input';
import { Select } from './select';
import { Textarea } from './textarea';

const meta = {
  title: 'UI/Field',
  component: Field,
  args: {
    id: 'story-field',
    label: 'Full name',
    children: <Input autoComplete="name" />,
  },
} satisfies Meta<typeof Field>;

export default meta;

type Story = StoryObj<typeof Field>;

export const Required: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field id="field-required" label="Full name" required>
        <Input autoComplete="name" />
      </Field>
    </div>
  ),
};

export const Optional: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field id="field-optional" label="Middle name" optional>
        <Input autoComplete="off" />
      </Field>
    </div>
  ),
};

export const Helper: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field
        id="field-helper"
        label="Phone"
        helper="We only use this for your booking."
      >
        <Input type="tel" autoComplete="tel" />
      </Field>
    </div>
  ),
};

export const ErrorReplacesHelper: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field
        id="field-error"
        label="Phone"
        helper="We only use this for your booking."
        error="Enter a valid phone number"
      >
        <Input type="tel" autoComplete="tel" defaultValue="123" />
      </Field>
    </div>
  ),
};

export const WithSelectAndTextarea: Story = {
  render: () => (
    <div className="flex w-80 flex-col gap-4 bg-bg-canvas p-4">
      <Field id="field-select" label="Service" error="Choose a service">
        <Select defaultValue="">
          <option value="" disabled>
            Choose a service
          </option>
          <option value="cut">Haircut</option>
        </Select>
      </Field>
      <Field id="field-textarea" label="Notes" error="Notes are too short">
        <Textarea defaultValue="Hi" />
      </Field>
    </div>
  ),
};
