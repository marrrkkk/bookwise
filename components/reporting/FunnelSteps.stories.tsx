import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { FunnelSteps } from './FunnelSteps';

const meta = {
  title: 'Reporting/FunnelSteps',
  component: FunnelSteps,
} satisfies Meta<typeof FunnelSteps>;

export default meta;
type Story = StoryObj<typeof FunnelSteps>;

function Panel({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-2xl bg-bg-canvas p-4">{children}</div>;
}

export const BookingFunnel: Story = {
  render: () => (
    <Panel>
      <FunnelSteps
        steps={[
          {
            label: 'Booking page viewed',
            count: 1204,
            conversionFromPrevPct: null,
          },
          {
            label: 'Service selected',
            count: 612,
            conversionFromPrevPct: 50.8,
          },
          { label: 'Staff selected', count: 540, conversionFromPrevPct: 88.2 },
          { label: 'Date selected', count: 430, conversionFromPrevPct: 79.6 },
          { label: 'Slot selected', count: 388, conversionFromPrevPct: 90.2 },
          { label: 'Details started', count: 301, conversionFromPrevPct: 77.6 },
          {
            label: 'Booking submitted',
            count: 265,
            conversionFromPrevPct: 88.0,
          },
          {
            label: 'Booking confirmed',
            count: 248,
            conversionFromPrevPct: 93.6,
          },
        ]}
        interpretation="Most drop-off is between viewing the page and selecting a service."
      />
    </Panel>
  ),
};

export const Empty: Story = {
  render: () => (
    <Panel>
      <FunnelSteps steps={[]} />
    </Panel>
  ),
};
