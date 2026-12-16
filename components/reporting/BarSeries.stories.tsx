import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { BarSeries } from './BarSeries';

const meta = {
  title: 'Reporting/BarSeries',
  component: BarSeries,
} satisfies Meta<typeof BarSeries>;

export default meta;
type Story = StoryObj<typeof BarSeries>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="w-full max-w-2xl bg-bg-canvas p-4">{children}</div>
  );
}

export const RevenueByDay: Story = {
  render: () => (
    <Panel>
      <BarSeries
        points={[
          { label: '2026-12-13', value: 45000 },
          { label: '2026-12-14', value: 62000 },
          { label: '2026-12-15', value: 38000 },
          { label: '2026-12-16', value: 71000 },
        ]}
        formatValue={(value) => `$${value / 100}`}
      />
    </Panel>
  ),
};

export const SplitByService: Story = {
  render: () => (
    <Panel>
      <BarSeries
        points={[
          { label: '2026-12-15', sub: 'Haircut', value: 32000 },
          { label: '2026-12-15', sub: 'Colour', value: 21000 },
          { label: '2026-12-16', sub: 'Haircut', value: 28000 },
          { label: '2026-12-16', sub: 'Colour', value: 39000 },
        ]}
        formatValue={(value) => `$${value / 100}`}
      />
    </Panel>
  ),
};

export const Empty: Story = {
  render: () => (
    <Panel>
      <BarSeries points={[]} />
    </Panel>
  ),
};
