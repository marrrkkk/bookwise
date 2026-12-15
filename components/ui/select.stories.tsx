import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Field } from './field';
import { Select } from './select';

const meta = {
  title: 'UI/Select',
  component: Select,
  args: {
    'aria-label': 'Service',
    children: (
      <>
        <option value="cut">Haircut</option>
        <option value="colour">Colour</option>
      </>
    ),
  },
} satisfies Meta<typeof Select>;

export default meta;

type Story = StoryObj<typeof Select>;

const options = (
  <>
    <option value="cut">Haircut</option>
    <option value="colour">Colour</option>
    <option value="style">Style</option>
  </>
);

export const NativeWithField: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field id="story-service" label="Service" required>
        <Select defaultValue="cut">{options}</Select>
      </Field>
    </div>
  ),
};

export const PlaceholderOption: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field id="story-service-placeholder" label="Service" optional>
        <Select defaultValue="">
          <option value="" disabled>
            Choose a service
          </option>
          {options}
        </Select>
      </Field>
    </div>
  ),
};

export const Invalid: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Field
        id="story-service-invalid"
        label="Service"
        error="Choose a service"
      >
        <Select defaultValue="">
          <option value="" disabled>
            Choose a service
          </option>
          {options}
        </Select>
      </Field>
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <Select aria-label="Service (disabled)" disabled defaultValue="cut">
        {options}
      </Select>
    </div>
  ),
};
