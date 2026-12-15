import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Breadcrumb } from './breadcrumb';

const meta = {
  title: 'UI/Breadcrumb',
  component: Breadcrumb,
} satisfies Meta<typeof Breadcrumb>;

export default meta;

type Story = StoryObj<typeof Breadcrumb>;

export const DeepSettings: Story = {
  render: () => (
    <div className="bg-bg-canvas p-4">
      <Breadcrumb
        items={[
          { label: 'Settings', href: '/app/settings/business' },
          { label: 'Team roles' },
        ]}
      />
    </div>
  ),
};
