import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { DangerZone } from './danger-zone';

const meta = {
  title: 'UI/DangerZone',
  component: DangerZone,
} satisfies Meta<typeof DangerZone>;

export default meta;

type Story = StoryObj<typeof DangerZone>;

export const Basic: Story = {
  render: () => (
    <div className="w-full max-w-xl bg-bg-canvas p-4">
      <DangerZone
        description="These actions cannot be undone."
        actions={[
          {
            id: 'export',
            label: 'Export all data',
            description: 'Download everything as a single file.',
          },
          {
            id: 'delete-tenant',
            label: 'Delete workspace',
            description:
              'Deletes the business, its team, clients and bookings.',
            confirmationText: 'DELETE',
            confirmLabel: 'Delete workspace',
          },
        ]}
        onConfirm={() => undefined}
      />
    </div>
  ),
};
