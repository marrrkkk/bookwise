import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Radio, RadioGroup } from './radio';

const meta = {
  title: 'UI/Radio',
  component: RadioGroup,
  args: { 'aria-label': 'Deposit' },
} satisfies Meta<typeof RadioGroup>;

export default meta;

type Story = StoryObj<typeof RadioGroup>;

export const Group: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <RadioGroup label="Deposit" defaultValue="half">
        <Radio value="none" label="No deposit" />
        <Radio
          value="half"
          label="Half now"
          description="The rest is due at the visit."
        />
        <Radio value="full" label="Full now" />
      </RadioGroup>
    </div>
  ),
};

export const GroupError: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <RadioGroup
        label="Deposit"
        description="Choose how guests pay."
        error="Choose a deposit option"
      >
        <Radio value="none" label="No deposit" />
        <Radio value="full" label="Full now" />
      </RadioGroup>
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div className="w-80 bg-bg-canvas p-4">
      <RadioGroup label="Deposit" defaultValue="full" disabled>
        <Radio value="full" label="Full now" />
        <Radio value="none" label="No deposit" />
      </RadioGroup>
    </div>
  ),
};
