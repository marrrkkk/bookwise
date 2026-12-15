import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { CopyField } from './copy-field';
import { LiveRegion } from './live-region';

const meta = {
  title: 'UI/CopyField',
  component: CopyField,
} satisfies Meta<typeof CopyField>;

export default meta;

type Story = StoryObj<typeof CopyField>;

export const Basic: Story = {
  render: () => (
    <div className="w-full max-w-md bg-bg-canvas p-4">
      <LiveRegion />
      <div className="flex flex-col gap-4">
        <CopyField
          id="booking-url"
          label="Booking page link"
          value="https://bookwise.example/b/bright-nails"
        />
        <CopyField
          id="api-key"
          label="API key"
          value="bw_live_4f8ac21d9e07"
          revealable
        />
      </div>
    </div>
  ),
};
