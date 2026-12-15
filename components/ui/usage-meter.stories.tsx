import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { UsageMeter } from './usage-meter';

const meta = {
  title: 'UI/UsageMeter',
  component: UsageMeter,
} satisfies Meta<typeof UsageMeter>;

export default meta;

type Story = StoryObj<typeof UsageMeter>;

export const Matrix: Story = {
  render: () => (
    <div className="flex w-96 max-w-full flex-col gap-4 bg-bg-canvas p-4">
      <UsageMeter label="Team members" used={3} limit={10} />
      <UsageMeter label="Team members" used={10} limit={10} />
      <UsageMeter
        label="Storage"
        used={120}
        limit={100}
        formatValue={(n) => `${n} GB`}
      />
    </div>
  ),
};
