import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Button } from './button';
import { PageHeader } from './page-header';

const meta = {
  title: 'UI/PageHeader',
  component: PageHeader,
} satisfies Meta<typeof PageHeader>;

export default meta;

type Story = StoryObj<typeof PageHeader>;

export const Basic: Story = {
  render: () => (
    <div className="bg-bg-canvas p-4">
      <PageHeader
        title="Business settings"
        description="Name, slug, timezone and currency for the whole workspace."
        actions={<Button variant="secondary">Preview booking page</Button>}
      />
    </div>
  ),
};
