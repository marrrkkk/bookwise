import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Field } from './field';
import { Textarea } from './textarea';

const meta = {
  title: 'UI/Textarea',
  component: Textarea,
  args: { 'aria-label': 'Notes', placeholder: 'Anything to note?' },
} satisfies Meta<typeof Textarea>;

export default meta;

type Story = StoryObj<typeof Textarea>;

export const AutoGrow: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field
        id="story-notes"
        label="Notes"
        helper="Grows from 1 to 8 rows, then scrolls."
      >
        <Textarea defaultValue="First line" />
      </Field>
    </div>
  ),
};

export const Invalid: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field
        id="story-notes-invalid"
        label="Notes"
        error="Tell us a little more"
      >
        <Textarea defaultValue="Hi" />
      </Field>
    </div>
  ),
};

export const DisabledReadonly: Story = {
  render: () => (
    <div className="flex w-80 flex-col gap-4 bg-bg-canvas p-4">
      <Textarea
        aria-label="Disabled notes"
        disabled
        defaultValue="Cannot edit"
      />
      <Textarea
        aria-label="Read-only notes"
        readOnly
        defaultValue="Reference only"
      />
    </div>
  ),
};
