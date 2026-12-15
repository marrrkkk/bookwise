import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Avatar } from './avatar';
import { Badge } from './badge';
import { ListRow } from './list-row';

const meta = {
  title: 'UI/ListRow',
  component: ListRow,
} satisfies Meta<typeof ListRow>;

export default meta;

type Story = StoryObj<typeof ListRow>;

export const Matrix: Story = {
  render: () => (
    <div className="w-full max-w-xl bg-bg-canvas">
      <ListRow
        leading={<Avatar name="Marco Rossi" size={32} />}
        primary="Marco Rossi"
        secondary="Owner · Full access"
        trailing={
          <Badge tone="brand" variant="dot">
            Owner
          </Badge>
        }
        href="#team"
      />
      <ListRow
        primary="Weekly hours"
        secondary="Mon–Fri 9:00–17:00"
        onClick={() => undefined}
      />
      <ListRow
        primary="Plain row"
        secondary="Not interactive"
        chevron={false}
      />
    </div>
  ),
};
