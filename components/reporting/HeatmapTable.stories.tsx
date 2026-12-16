import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { HeatmapTable } from './HeatmapTable';

const meta = {
  title: 'Reporting/HeatmapTable',
  component: HeatmapTable,
} satisfies Meta<typeof HeatmapTable>;

export default meta;
type Story = StoryObj<typeof HeatmapTable>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="w-full max-w-2xl bg-bg-canvas p-4">{children}</div>
  );
}

export const Occupancy: Story = {
  render: () => (
    <Panel>
      <HeatmapTable
        caption="Occupancy percentage by staff member, day of week, and hour"
        columnLabels={['Mon 09:00', 'Mon 10:00', 'Tue 09:00', 'Tue 10:00']}
        rows={[
          {
            label: 'Marco R.',
            cells: [
              { value: 4200, label: '42.0%' },
              { value: 8700, label: '87.0%' },
              { value: 0, label: '—' },
              { value: 5100, label: '51.0%' },
            ],
          },
          {
            label: 'Lena S.',
            cells: [
              { value: 6300, label: '63.0%' },
              { value: 0, label: '—' },
              { value: 7400, label: '74.0%' },
              { value: 2900, label: '29.0%' },
            ],
          },
        ]}
      />
    </Panel>
  ),
};

export const Empty: Story = {
  render: () => (
    <Panel>
      <HeatmapTable rows={[]} />
    </Panel>
  ),
};
