import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { BarSeries } from './BarSeries';
import { ChartCard } from './ChartCard';
import { DataTable } from './DataTable';

const meta = {
  title: 'Reporting/ChartCard',
  component: ChartCard,
} satisfies Meta<typeof ChartCard>;

export default meta;
type Story = StoryObj<typeof ChartCard>;

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="w-full max-w-2xl bg-bg-canvas p-4">{children}</div>
  );
}

const POINTS = [
  { label: '2026-12-13', value: 45000 },
  { label: '2026-12-14', value: 62000 },
  { label: '2026-12-15', value: 71000 },
];
const ROWS = POINTS.map((point) => [
  point.label,
  `$${point.value / 100}.00`,
]);

function Example({ defaultShowTable = false }: { defaultShowTable?: boolean }) {
  return (
    <Panel>
      <ChartCard
        name="revenue"
        title="Revenue over time"
        definition="Sum of visits.total_minor for finalised visits, by finalised_at in the tenant timezone."
        asOfISO="2026-12-15T11:12:00Z"
        defaultShowTable={defaultShowTable}
        table={<DataTable headers={['Bucket', 'Gross']} rows={ROWS} />}
      >
        <BarSeries
          points={POINTS}
          formatValue={(value) => `$${value / 100}`}
        />
      </ChartCard>
    </Panel>
  );
}

export const ChartView: Story = {
  render: () => <Example />,
};

export const TableView: Story = {
  render: () => <Example defaultShowTable />,
};
